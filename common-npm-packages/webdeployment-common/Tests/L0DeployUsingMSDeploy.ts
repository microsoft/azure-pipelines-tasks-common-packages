import assert = require("assert");
import fs = require("fs");
import os = require("os");
import path = require("path");
import sinon = require("sinon");
import tl = require("azure-pipelines-task-lib/task");
import { filterExternalOutput } from "azure-pipelines-task-lib/externaloutput";
import { IExecOptions } from "azure-pipelines-task-lib/toolrunner";
import childProcess = require("child_process");
import { EventEmitter } from "events";
import { PassThrough, Transform } from "stream";
import utility = require("../utility");
import msDeployUtility = require("../msdeployutility");

import { DeployUsingMSDeploy, executeWebDeploy, getFilteredSecretAliases } from "../deployusingmsdeploy";
import { Package } from "../packageUtility";

const WebDeploymentCompatibilityFixEnabled = "WebDeploymentCompatibilityFixEnabled";
const DisableWebDeploymentExternalOutputFilter = "DisableWebDeploymentExternalOutputFilter";

export function runDeployUsingMSDeployTests(): void {
    let sandbox: sinon.SinonSandbox;
    let execStub: sinon.SinonStub;
    let legacyExecStub: sinon.SinonStub;
    let spawnStub: sinon.SinonStub;
    let variableStub: sinon.SinonStub;
    let featureStub: sinon.SinonStub;
    let toolPathStub: sinon.SinonStub;
    let shortPathStub: sinon.SinonStub;
    let workingDirectory: string;
    let stderrOutput: string | string[];
    let stdoutOutput: string | string[];
    let exitSignal: string;
    let killStub: sinon.SinonStub;
    const regularToolPath = "C:\\Tools\\msdeploy.exe";
    const spacedToolPath = "C:\\Program Files\\IIS\\Microsoft Web Deploy V3\\msdeploy.exe";

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        stderrOutput = "";
        stdoutOutput = "";
        exitSignal = null;
        workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "msdeploy-test-"));
        variableStub = sandbox.stub(tl, "getVariable").callsFake((name: string) => {
            return name === "System.DefaultWorkingDirectory" ? workingDirectory : undefined;
        });
        featureStub = sandbox.stub(tl, "getPipelineFeature").returns(false);
        execStub = sandbox.stub().resolves(0);
        legacyExecStub = sandbox.stub(tl, "exec").callsFake(execStub);
        killStub = sandbox.stub();
        spawnStub = sandbox.stub(childProcess, "spawn").callsFake((tool, args, options) => {
            const child = Object.assign(new EventEmitter(), {
                stdout: new PassThrough(),
                stderr: new PassThrough(),
                kill: killStub
            });
            execStub(tool, args, options).then(
                (code: number) => setImmediate(() => {
                    for (const chunk of [].concat(stdoutOutput || [])) {
                        child.stdout.write(chunk);
                    }
                    for (const chunk of [].concat(stderrOutput || [])) {
                        child.stderr.write(chunk);
                    }
                    child.stdout.end();
                    child.stderr.end();
                    child.emit("close", code, exitSignal);
                }),
                (error: Error) => setImmediate(() => child.emit("error", error)));
            return child;
        });
        toolPathStub = sandbox.stub(msDeployUtility, "getMSDeployFullPath").resolves(regularToolPath);
        shortPathStub = sandbox.stub(msDeployUtility, "getSpaceSafeToolPath").throws(new Error("8.3 names unavailable"));
        sandbox.stub(utility, "isMSDeployPackage").resolves(false);
    });

    afterEach(() => {
        sandbox.restore();
        tl.rmRF(workingDirectory);
    });

    function stubSecureFlag(enabled: boolean, compatibilityEnabled: boolean = false, disableOutputFilter: boolean = false): void {
        featureStub.callsFake((feature: string) => {
            return feature === "SecureMSDeployCommandExecution" ? enabled
                : feature === WebDeploymentCompatibilityFixEnabled ? compatibilityEnabled
                : feature === DisableWebDeploymentExternalOutputFilter ? disableOutputFilter : false;
        });
    }

    function deploy(packagePath: string, enabled: boolean, compatibilityEnabled: boolean,
        additionalArguments: string = null, setParametersFile: string = null): Promise<void> {
        stubSecureFlag(enabled, compatibilityEnabled);
        return DeployUsingMSDeploy(packagePath, "webapp_name", null, false, false, false, null,
            setParametersFile, additionalArguments, false, setParametersFile !== null);
    }

    function stubCopiedParameterFile(copiedFile: string): void {
        // MSDeploy uses Windows paths; keep the real cleanup fixture native to the test host.
        const windowsPath = path.win32.join("C:\\msdeploy-test", path.basename(copiedFile));
        sandbox.stub(utility, "copySetParamFileIfItExists").returns(windowsPath);
        sandbox.stub(tl, "rmRF").callThrough().withArgs(windowsPath).callsFake(() => fs.unlinkSync(copiedFile));
    }

    function stubErrorFileLookup(): void {
        const windowsPath = workingDirectory + "\\" + msDeployUtility.ERROR_FILE_NAME;
        const nativePath = path.join(workingDirectory, msDeployUtility.ERROR_FILE_NAME);
        const readFileSync = fs.readFileSync;
        sandbox.stub(tl, "exist").callThrough().withArgs(windowsPath).callsFake(() => fs.existsSync(nativePath));
        sandbox.stub(fs, "readFileSync").callThrough().withArgs(windowsPath, "utf-8")
            .callsFake(() => readFileSync(nativePath, "utf-8"));
    }

    function expectedArguments(packagePath: string): string[] {
        return ["-verb:sync", "-source:package='" + packagePath + "'", "-dest:contentPath='webapp_name'",
            "-enableRule:DoNotDeleteRule"];
    }

    function assertInvocation(expectedArgs: string[], secure: boolean, callIndex: number = 0): void {
        const [toolPath, args, rawOptions] = execStub.getCall(callIndex).args;
        const options = rawOptions as IExecOptions & childProcess.SpawnOptions;
        assert.strictEqual(toolPath, secure ? regularToolPath : "msdeploy");
        assert.deepStrictEqual(args, expectedArgs);
        if (secure) {
            assert.deepStrictEqual(Object.keys(options).sort(), ["argv0", "shell", "windowsVerbatimArguments"]);
            assert.strictEqual(options.argv0, '"' + regularToolPath + '"');
            assert.strictEqual(legacyExecStub.called, false);
            assert.strictEqual(spawnStub.callCount, execStub.callCount);
        } else {
            assert.deepStrictEqual(Object.keys(options).sort(), ["errStream", "externalOutput", "failOnStdErr", "shell", "windowsVerbatimArguments"]);
            assert.strictEqual(options.failOnStdErr, true);
            assert.ok(options.errStream instanceof fs.WriteStream);
            assert.strictEqual(spawnStub.called, false);
        }
        assert.strictEqual(options.shell, !secure);
        assert.strictEqual(options.windowsVerbatimArguments, true);
        assert.strictEqual(shortPathStub.called, false, "execution must not depend on short paths or invoke cmd.exe to resolve them");
    }

    for (const executablePath of [regularToolPath, spacedToolPath, "C:\\Tools with `backticks\\msdeploy.exe",
        "C:\\Tools & %PATH% ! ^ (v1)\\msdeploy.exe"]) {
        it(`should use the original executable path '${executablePath}' without a shell or short-path conversion`, async () => {
            toolPathStub.resolves(executablePath);
            const packagePath = "C:\\Release Builds\\My App (Release Build) v1.0.zip";

            await deploy(packagePath, true, true);

            assert.strictEqual(execStub.calledOnce, true);
            assert.strictEqual(execStub.firstCall.args[0], executablePath);
            const options = execStub.firstCall.args[2] as childProcess.SpawnOptions;
            assert.deepStrictEqual(execStub.firstCall.args[1], expectedArguments(packagePath));
            assert.strictEqual(options.shell, false);
            assert.strictEqual(options.windowsVerbatimArguments, true);
            assert.strictEqual(options.argv0, '"' + executablePath + '"');
            assert.strictEqual(legacyExecStub.called, false);
            assert.strictEqual(spawnStub.calledOnce, true);
            assert.strictEqual(shortPathStub.called, false);
        });
    }

    it("should preserve the exact legacy executable, options and argument array when the flag is off", async () => {
        const packagePath = "C:\\Release Builds\\my package.zip";
        await deploy(packagePath, false, false, "-skip:objectName=filePath,absolutePath='C:\\My Site\\web.config'");

        assert.strictEqual(execStub.calledOnce, true);
        assertInvocation(["-verb:sync", "-source:package='" + packagePath + "'", "-dest:contentPath='webapp_name'",
            '-skip:objectName=filePath,absolutePath="C:\\My Site\\web.config"', "-enableRule:DoNotDeleteRule"], false);
    });

    it("should preserve complete profile, site, virtual application and additional arguments containing spaces and backticks", async () => {
        stubSecureFlag(true, true);
        const packagePath = "C:\\Release `Builds\\R&D 100%-release.zip";
        const profile = { publishUrl: "site.scm.azurewebsites.net:443", userName: "$site `user", userPWD: "pass `word" };
        await DeployUsingMSDeploy(packagePath, "my `site", profile, false, false, false, "virtual `app",
            null, "-setParam:name='Display Name',value='hello `world' -retryAttempts:11", false, false);

        assert.strictEqual(execStub.calledOnce, true);
        const expected = ["-verb:sync", "-source:package='" + packagePath + "'",
            "-dest:contentPath='my `site/virtual `app',ComputerName='https://site.scm.azurewebsites.net:443/msdeploy.axd?site=my `site'," +
            "UserName='$site `user',Password='pass `word',AuthType='Basic'",
            '-setParam:name="Display Name",value="hello `world"', "-retryAttempts:11", "-enableRule:DoNotDeleteRule"];
        assert.deepStrictEqual(execStub.firstCall.args[1], expected);
        assert.strictEqual(execStub.firstCall.args[0], regularToolPath);
        assert.strictEqual((execStub.firstCall.args[2] as IExecOptions).shell, false);
    });

    it("should preserve a connection string with spaces and commas as exactly one additional argument", async () => {
        const value = "Encrypt=True;Data Source=some-sql-server.database.windows.net,1433;Initial Catalog=my database;User Id=someuser;Password=p@ss;";
        await deploy("package.zip", true, true, "-setParam:name='ConnectionString',value='" + value + "'");

        assert.strictEqual(execStub.calledOnce, true);
        assert.deepStrictEqual(execStub.firstCall.args[1], ["-verb:sync", "-source:package='package.zip'",
            "-dest:contentPath='webapp_name'", '-setParam:name="ConnectionString",value="' + value + '"',
            "-enableRule:DoNotDeleteRule"]);
    });

    it("should preserve shell metacharacters literally in package paths and additional argument values", async () => {
        const packagePath = "C:\\Release Builds\\app & %PATH% ! ^ (v1) ; $ `build.zip";
        const value = "literal & %PATH% ! ^ | < > ; $ ` (value)";

        await deploy(packagePath, true, true, "-setParam:name='Display Name',value='" + value + "'");

        assert.strictEqual(execStub.calledOnce, true);
        assertInvocation(["-verb:sync", "-source:package='" + packagePath + "'", "-dest:contentPath='webapp_name'",
            '-setParam:name="Display Name",value="' + value + '"', "-enableRule:DoNotDeleteRule"], true);
    });

    it("should keep the secure user agent with spaces and backticks in one argument", async () => {
        stubSecureFlag(true, true);
        variableStub.withArgs("AZURE_HTTP_USER_AGENT").returns("my `user agent");
        await DeployUsingMSDeploy("package.zip", "site", {
            publishUrl: "site.scm.azurewebsites.net", userName: "user", userPWD: "password"
        }, false, false, false, null, null, null, false, false);

        assert.strictEqual(execStub.calledOnce, true);
        assertInvocation(["-verb:sync", "-source:package='package.zip'",
            "-dest:contentPath='site',ComputerName='https://site.scm.azurewebsites.net/msdeploy.axd?site=site'," +
            "UserName='user',Password='password',AuthType='Basic'",
            "-enableRule:DoNotDeleteRule", '-userAgent:"my `user agent"'], true);
    });

    for (const invalidPackage of ["app'payload.zip", 'app"payload.zip', "app\rpayload.zip", "app\npayload.zip"]) {
        it(`should reject an unsafe package value ${JSON.stringify(invalidPackage)} before executing`, async () => {
            await assert.rejects(deploy(invalidPackage, true, true), /quotes and newlines are not allowed/);
            assert.strictEqual(execStub.called, false);
        });
    }

    for (const newline of ["\r", "\n"]) {
        it(`should reject additional arguments containing ${JSON.stringify(newline)} before executing`, async () => {
            await assert.rejects(deploy("package.zip", true, true, "-setParam:name='name',value='one" + newline + "two'"),
                /newlines are not allowed/);
            assert.strictEqual(execStub.called, false);
        });
    }

    for (const failDeployment of [false, true]) {
        it(`should keep a copied parameter filename with spaces intact and clean up after ${failDeployment ? "exhausted retries" : "success"}`, async () => {
            const copiedFile = path.join(workingDirectory, "my `parameters.xml");
            fs.writeFileSync(copiedFile, "<parameters />");
            stubCopiedParameterFile(copiedFile);
            const originalPath = process.env.PATH;
            if (failDeployment) {
                execStub.rejects(new Error("deployment failed"));
                await assert.rejects(deploy("package.zip", true, true, null, "input.xml"), /deployment failed/);
            } else {
                execStub.onFirstCall().rejects(new Error("retryable failure"));
                await deploy("package.zip", true, true, null, "input.xml");
            }

            assert.strictEqual(execStub.callCount, failDeployment ? 3 : 2);
            for (const call of execStub.getCalls()) {
                assert.deepStrictEqual(call.args[1], ["-verb:sync", "-source:package='package.zip'",
                    "-dest:contentPath='webapp_name'", '-setParamFile="my `parameters.xml"', "-enableRule:DoNotDeleteRule"]);
                assert.strictEqual(call.args[0], regularToolPath);
                assert.strictEqual((call.args[2] as IExecOptions).shell, false);
                assert.strictEqual((call.args[2] as childProcess.SpawnOptions).windowsVerbatimArguments, true);
                assert.strictEqual((call.args[2] as childProcess.SpawnOptions).argv0, '"' + regularToolPath + '"');
            }
            assert.strictEqual(fs.existsSync(copiedFile), false);
            assert.strictEqual(process.env.PATH, originalPath);
        });
    }

    it("should clean up the parameter file and restore PATH when secure validation fails", async () => {
        const copiedFile = path.join(workingDirectory, "parameters.xml");
        fs.writeFileSync(copiedFile, "<parameters />");
        stubCopiedParameterFile(copiedFile);
        const originalPath = process.env.PATH;

        await assert.rejects(deploy("app'payload.zip", true, true, null, "input.xml"));

        assert.strictEqual(execStub.called, false);
        assert.strictEqual(fs.existsSync(copiedFile), false);
        assert.strictEqual(process.env.PATH, originalPath);
    });

    it("should leave the legacy parameter-file splitting and execution options unchanged", async () => {
        const copiedFile = path.join(workingDirectory, "my parameters.xml");
        fs.writeFileSync(copiedFile, "<parameters />");
        stubCopiedParameterFile(copiedFile);

        await deploy("package.zip", false, false, null, "input.xml");

        assert.strictEqual(execStub.calledOnce, true);
        assertInvocation(["-verb:sync", "-source:package='package.zip'", "-dest:contentPath='webapp_name'",
            "-setParamFile=my", "parameters.xml", "-enableRule:DoNotDeleteRule"], false);
        assert.strictEqual(fs.existsSync(copiedFile), false);
    });

    it("should keep a folder path ending in a backslash as a complete secure argument", async () => {
        stubSecureFlag(true, true);
        await DeployUsingMSDeploy("C:\\My `Site\\", "my `site", null, false, false, false,
            "my `application", null, null, true, true);

        assert.strictEqual(execStub.calledOnce, true);
        assertInvocation(["-verb:sync", "-source:IisApp='C:\\My `Site\\'",
            "-dest:iisApp='my `site/my `application'", "-enableRule:DoNotDeleteRule"], true);
    });

    it("should use the same secure execution options through executeWebDeploy", async () => {
        stubSecureFlag(true, true);
        toolPathStub.resolves(spacedToolPath);
        sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(" -verb:sync -source:package=\"'my package.zip'\"");
        const originalPath = process.env.PATH;
        const result = await executeWebDeploy({ package: null, appName: "site" });

        assert.strictEqual(result.isSuccess, true);
        assert.strictEqual(execStub.firstCall.args[0], spacedToolPath);
        assert.deepStrictEqual(execStub.firstCall.args[1], ["-verb:sync", "-source:package='my package.zip'"]);
        assert.strictEqual((execStub.firstCall.args[2] as IExecOptions).shell, false);
        assert.strictEqual((execStub.firstCall.args[2] as childProcess.SpawnOptions).windowsVerbatimArguments, true);
        assert.strictEqual((execStub.firstCall.args[2] as childProcess.SpawnOptions).argv0, '"' + spacedToolPath + '"');
        assert.strictEqual(legacyExecStub.called, false);
        assert.strictEqual(shortPathStub.called, false);
        assert.strictEqual(process.env.PATH, originalPath);
    });

    it("should retain value-level quotes without outer argument quotes in the raw MSDeploy command line", async () => {
        stubSecureFlag(true, true);
        const source = path.join(workingDirectory, "source `folder & %PATH% with spaces");
        const parameters = path.join(workingDirectory, "parameters `file & %PATH% with spaces.xml");
        fs.mkdirSync(source);
        fs.writeFileSync(parameters, "<parameters />");

        const result = await executeWebDeploy({
            package: new Package(source),
            appName: "local `site",
            publishUrl: "localhost",
            userName: "unused",
            password: "unused",
            setParametersFile: parameters,
            additionalArguments: "-setParam:name='Display Name',value='literal `value & %PATH%'",
            useWebDeploy: true
        });

        assert.strictEqual(result.isSuccess, true);
        assertInvocation(["-verb:sync", "-source:IisApp='" + source + "'",
            "-dest:iisApp='local `site',ComputerName='https://localhost/msdeploy.axd?site=local `site'," +
            "UserName='unused',Password='unused',AuthType='Basic'",
            '-setParamFile="' + parameters + '"',
            '-setParam:name="Display Name",value="literal `value & %PATH%"', "-enableRule:DoNotDeleteRule"], true);
        const args = execStub.firstCall.args[1] as string[];
        assert.ok(args.every(arg => arg.startsWith("-")), "no whole argument may be wrapped in double quotes");
        assert.strictEqual(fs.existsSync(parameters), true, "executeWebDeploy does not own the supplied parameter file");
    });

    for (const entryPoint of ["DeployUsingMSDeploy", "executeWebDeploy"]) {
        it(`should forward secure stdout through ${entryPoint} without logging credential arguments`, async () => {
            stubSecureFlag(true, true);
            stdoutOutput = "MSDeploy output\n";
            const outputStub = sandbox.stub(process.stdout, "write").returns(true);
            const debugSpy = sandbox.spy(tl, "debug");
            const secret = "my-secret-password";
            const additional = "-setParam:name='Credential',value='" + secret + "',kind='TextFile'";

            if (entryPoint === "DeployUsingMSDeploy") {
                await DeployUsingMSDeploy("package.zip", "site", {
                    publishUrl: "localhost", userName: "user", userPWD: secret
                }, false, false, false, null, null, additional, false, false);
            } else {
                sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(
                    ' -verb:sync -dest:auto,Password="' + secret + '"');
                const result = await executeWebDeploy({ package: null, appName: "site" });
                assert.strictEqual(result.isSuccess, true);
            }

            assert.ok(outputStub.getCalls().some(call =>
                Buffer.isBuffer(call.args[0]) && call.args[0].toString() === stdoutOutput));
            assert.strictEqual(debugSpy.getCalls().some(call => String(call.args[0]).includes(secret)), false);
            assert.strictEqual(spawnStub.calledOnce, true);
            assert.strictEqual(legacyExecStub.called, false);
        });

        for (const failure of ["stderr", "nonzero exit", "launch error", "signal"]) {
            it(`should preserve parameter ownership and restore PATH after ${failure} through ${entryPoint}`, async () => {
                const parameters = path.join(workingDirectory, "my `parameters.xml");
                fs.writeFileSync(parameters, "<parameters />");
                const originalPath = process.env.PATH;
                const debugSpy = sandbox.spy(tl, "debug");
                const secret = "launch-metadata-secret";
                if (failure === "stderr") {
                    stderrOutput = "ERROR_CERTIFICATE_VALIDATION_FAILED";
                } else if (failure === "nonzero exit") {
                    execStub.resolves(23);
                } else if (failure === "launch error") {
                    execStub.rejects(Object.assign(new Error("spawn ENOENT"), { spawnargs: [secret] }));
                } else {
                    execStub.resolves(null);
                    exitSignal = "SIGTERM";
                }

                if (entryPoint === "DeployUsingMSDeploy") {
                    stubCopiedParameterFile(parameters);
                    const expectedError = failure === "stderr" ? /MSDeploy wrote to stderr/
                        : failure === "nonzero exit" ? /MSDeploy exited with code 23/
                        : failure === "launch error" ? /spawn ENOENT/
                        : /MSDeploy was terminated by signal SIGTERM/;
                    await assert.rejects(deploy("package.zip", true, true, null, "input.xml"), expectedError);
                    assert.strictEqual(spawnStub.callCount, 3);
                    assert.strictEqual(fs.existsSync(parameters), false);
                } else {
                    stubSecureFlag(true, true);
                    stubErrorFileLookup();
                    sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(" -verb:sync");
                    const result = await executeWebDeploy({ package: null, appName: "site", setParametersFile: parameters });
                    assert.strictEqual(result.isSuccess, false);
                    assert.strictEqual(result.error, stderrOutput);
                    assert.strictEqual(result.errorCode, stderrOutput);
                    assert.strictEqual(spawnStub.calledOnce, true);
                    assert.strictEqual(fs.existsSync(parameters), true);
                }
                assert.strictEqual(process.env.PATH, originalPath);
                assert.strictEqual(legacyExecStub.called, false);
                assert.strictEqual(shortPathStub.called, false);
                assert.strictEqual(debugSpy.getCalls().some(call => String(call.args[0]).includes(secret)), false);
            });
        }
    }

    for (const entryPoint of ["DeployUsingMSDeploy", "executeWebDeploy"]) {
        for (const secureEnabled of [false, true]) {
            for (const compatibilityEnabled of [false, true]) {
                it(`should preserve ${entryPoint} rollout behavior with secure=${secureEnabled}, compatibility=${compatibilityEnabled}`, async () => {
                    stubSecureFlag(secureEnabled, compatibilityEnabled);
                    const fixesEnabled = secureEnabled && compatibilityEnabled;
                    const source = path.join(workingDirectory, "source folder");
                    const parameters = path.join(workingDirectory, "my parameters.xml");
                    fs.mkdirSync(source);
                    fs.writeFileSync(parameters, "<parameters />");
                    const shortToolPath = "C:\\PROGRA~1\\IIS\\MICROS~1\\msdeploy.exe";
                    toolPathStub.resolves(spacedToolPath);
                    shortPathStub.returns(shortToolPath);
                    variableStub.withArgs("AZURE_HTTP_USER_AGENT").returns("my user agent");
                    const profile = { publishUrl: "localhost", userName: "user", userPWD: "password" };
                    const originalPath = process.env.PATH;
                    const debugSpy = sandbox.spy(tl, "debug");

                    if (entryPoint === "DeployUsingMSDeploy") {
                        stubCopiedParameterFile(parameters);
                        await DeployUsingMSDeploy(source, "site", profile, false, false, false, null,
                            "input.xml", "-retryAttempts:11", true, true);
                    } else {
                        const result = await executeWebDeploy({
                            package: new Package(source), appName: "site",
                            publishUrl: profile.publishUrl, userName: profile.userName, password: profile.userPWD,
                            setParametersFile: parameters, additionalArguments: "-retryAttempts:11", useWebDeploy: true
                        });
                        assert.strictEqual(result.isSuccess, true);
                    }

                    const suppliedParameters = entryPoint === "DeployUsingMSDeploy" ? "my parameters.xml" : parameters;
                    const expectedParameterArgs = fixesEnabled ? ['-setParamFile="' + suppliedParameters + '"']
                        : ("-setParamFile=" + suppliedParameters).split(" ").filter(arg => arg.length > 0);
                    const expectedUserAgentArgs = fixesEnabled ? ['-userAgent:"my user agent"'] : ["-userAgent:my", "user", "agent"];
                    assert.strictEqual(execStub.calledOnce, true);
                    assert.deepStrictEqual(execStub.firstCall.args[1], [
                        "-verb:sync", "-source:IisApp='" + source + "'",
                        "-dest:iisApp='site',ComputerName='https://localhost/msdeploy.axd?site=site'," +
                        "UserName='user',Password='password',AuthType='Basic'",
                        ...expectedParameterArgs, "-retryAttempts:11", "-enableRule:DoNotDeleteRule", ...expectedUserAgentArgs
                    ]);
                    if (fixesEnabled) {
                        assert.strictEqual(spawnStub.calledOnce, true);
                        assert.strictEqual(legacyExecStub.called, false);
                        assert.strictEqual(shortPathStub.called, false);
                        assert.strictEqual(execStub.firstCall.args[0], spacedToolPath);
                        assert.deepStrictEqual(execStub.firstCall.args[2], {
                            argv0: '"' + spacedToolPath + '"', windowsVerbatimArguments: true, shell: false
                        });
                    } else {
                        assert.strictEqual(spawnStub.called, false);
                        assert.strictEqual(legacyExecStub.calledOnce, true);
                        assert.strictEqual(execStub.firstCall.args[0], secureEnabled ? shortToolPath : "msdeploy");
                        const options = execStub.firstCall.args[2] as IExecOptions;
                        assert.deepStrictEqual(Object.keys(options).sort(), secureEnabled
                            ? ["errStream", "externalOutput", "failOnStdErr", "windowsVerbatimArguments"]
                            : ["errStream", "externalOutput", "failOnStdErr", "shell", "windowsVerbatimArguments"]);
                        assert.strictEqual(options.failOnStdErr, true);
                        assert.strictEqual(options.windowsVerbatimArguments, true);
                        assert.strictEqual(options.shell, secureEnabled ? undefined : true);
                        assert.ok(options.errStream instanceof fs.WriteStream);
                        assert.strictEqual(shortPathStub.calledOnce, secureEnabled);
                        if (secureEnabled) {
                            assert.deepStrictEqual(shortPathStub.firstCall.args, [spacedToolPath]);
                        }
                    }
                    assert.strictEqual(debugSpy.calledWith("the argument string is:"), !fixesEnabled);
                    assert.strictEqual(process.env.PATH, originalPath);
                    assert.strictEqual(fs.existsSync(parameters), entryPoint === "executeWebDeploy");
                });
            }
        }
    }

    for (const entryPoint of ["DeployUsingMSDeploy", "executeWebDeploy"]) {
        it(`should read compatibility configuration for every ${entryPoint} invocation`, async () => {
            shortPathStub.returns(regularToolPath);
            if (entryPoint === "executeWebDeploy") {
                sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(
                    expectedArguments("package.zip").join(" "));
            }
            const values = [false, true, false, true, false];
            const originalPath = process.env.PATH;

            for (let i = 0; i < values.length; i++) {
                stubSecureFlag(true, values[i]);
                if (entryPoint === "DeployUsingMSDeploy") {
                    await deploy("package.zip", true, values[i]);
                } else {
                    const result = await executeWebDeploy({ package: null, appName: "webapp_name" });
                    assert.strictEqual(result.isSuccess, true);
                }

                const [toolPath, args, options] = execStub.getCall(i).args;
                assert.strictEqual(toolPath, regularToolPath);
                assert.deepStrictEqual(args, expectedArguments("package.zip"));
                if (!values[i]) {
                    assert.deepStrictEqual(Object.keys(options).sort(), ["errStream", "externalOutput", "failOnStdErr", "windowsVerbatimArguments"]);
                    assert.strictEqual(options.windowsVerbatimArguments, true);
                    assert.strictEqual(options.failOnStdErr, true);
                    assert.strictEqual(options.shell, undefined);
                    assert.ok(options.errStream instanceof fs.WriteStream);
                } else {
                    assert.deepStrictEqual(options, {
                        argv0: '"' + regularToolPath + '"', windowsVerbatimArguments: true, shell: false
                    });
                }
                assert.strictEqual(process.env.PATH, originalPath);
            }

            assert.strictEqual(execStub.callCount, 5);
            assert.strictEqual(spawnStub.callCount, 2);
            assert.strictEqual(legacyExecStub.callCount, 3);
            assert.strictEqual(shortPathStub.callCount, 3);
        });
    }

    for (const compatibilityEnabled of [false]) {
        it(`should leave published executable-path validation unchanged with compatibility=${compatibilityEnabled}`, async () => {
            const toolPath = 'C:\\Bad"Path\r\n\\msdeploy.exe';
            toolPathStub.resolves(toolPath);
            shortPathStub.returns(toolPath);

            await deploy("package.zip", true, compatibilityEnabled);

            assert.strictEqual(legacyExecStub.calledOnce, true);
            assert.strictEqual(legacyExecStub.firstCall.args[0], toolPath);
            assert.deepStrictEqual(legacyExecStub.firstCall.args[1], expectedArguments("package.zip"));
            const options = legacyExecStub.firstCall.args[2] as IExecOptions;
            assert.deepStrictEqual(Object.keys(options).sort(), ["errStream", "externalOutput", "failOnStdErr", "windowsVerbatimArguments"]);
            assert.strictEqual(options.shell, undefined);
            assert.strictEqual(options.windowsVerbatimArguments, true);
            assert.strictEqual(options.failOnStdErr, true);
            assert.strictEqual(spawnStub.called, false);
        });

        it(`should preserve the published secure fail-closed error and telemetry with compatibility=${compatibilityEnabled}`, async () => {
            toolPathStub.resolves(spacedToolPath);
            shortPathStub.returns(spacedToolPath);
            const logStub = sandbox.stub(console, "log");
            const originalPath = process.env.PATH;
            const expectedError = "Secure MSDeploy execution could not resolve a space-free path for msdeploy.exe. " +
                "The deployment was stopped instead of falling back to shell-based execution.";

            await assert.rejects(deploy("package.zip", true, compatibilityEnabled),
                (error: Error) => error.message === expectedError);

            assert.strictEqual(spawnStub.called, false);
            assert.strictEqual(legacyExecStub.called, false);
            assert.strictEqual(execStub.called, false);
            assert.strictEqual(shortPathStub.callCount, 3);
            const telemetry = '##vso[telemetry.publish area=TaskHub;feature=AzureRmWebAppDeployment]' +
                '{"event":"SecureMSDeployCommandExecution","outcome":"SpaceFreeToolPathUnavailable"}';
            assert.strictEqual(logStub.getCalls().filter(call => call.args[0] === telemetry).length, 3);
            assert.strictEqual(process.env.PATH, originalPath);
        });
    }

    for (const disableOutputFilter of [false, true]) {
        const injected = "Deleting file: wwwroot\\" + "#".repeat(20) + "vso[task.setvariable variable=X]1\n";

        it(`should ${disableOutputFilter ? "pass through" : "neutralize"} ##vso[ markers in spawned MSDeploy stdout and stderr when filter disable=${disableOutputFilter}`, async () => {
            stubSecureFlag(true, true, disableOutputFilter);
            stdoutOutput = injected;
            stderrOutput = injected;
            stubErrorFileLookup();
            const written: Buffer[] = [];
            sandbox.stub(process.stdout, "write").callsFake((data: any) => {
                written.push(Buffer.from(data));
                return true;
            });
            sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(expectedArguments("package.zip").join(" "));

            const result = await executeWebDeploy({ package: null, appName: "webapp_name" });

            sandbox.restore();
            const stdout = Buffer.concat(written).toString().split(/(?<=\n)/)
                .filter(line => line.startsWith("Deleting file:")).join("");
            assert.strictEqual(result.isSuccess, false);
            if (disableOutputFilter) {
                assert.strictEqual(stdout, injected);
                assert.strictEqual(result.error, injected);
            } else {
                assert.ok(stdout.startsWith("Deleting file: wwwroot\\"), stdout);
                assert.strictEqual(stdout.includes("##vso["), false, stdout);
                assert.strictEqual(result.error.includes("##vso["), false, result.error);
                assert.ok(result.error.startsWith("Deleting file: wwwroot\\"));
            }
        });

        for (const secureEnabled of [false, true]) {
            it(`should ${disableOutputFilter ? "omit" : "add"} externalOutput for tl.exec with secure=${secureEnabled} when filter disable=${disableOutputFilter}`, async () => {
                shortPathStub.returns(regularToolPath);
                stubSecureFlag(secureEnabled, false, disableOutputFilter);
                sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(expectedArguments("package.zip").join(" "));

                const result = await executeWebDeploy({ package: null, appName: "webapp_name" });

                assert.strictEqual(result.isSuccess, true);
                const options = legacyExecStub.firstCall.args[2] as IExecOptions;
                if (disableOutputFilter) {
                    assert.strictEqual("externalOutput" in options, false);
                } else {
                    assert.deepStrictEqual(options.externalOutput, { source: "childProcess" });
                }
            });
        }
    }

    for (const [name, chunks, expected] of [
        ["a marker split across chunks", ["Deleting file: ##v", "so[task.setvariable variable=X]1\n"],
            "Deleting file: ##_vso[task.setvariable variable=X]1\n"],
        ["a marker in an unterminated final line", ["Done\n##vso[task.setvariable variable=X]1"],
            "Done\n##_vso[task.setvariable variable=X]1"],
        ["a partial marker at the end of output", ["Done\n##vs"], "Done\n##vs"]
    ] as [string, string[], string][]) {
        it(`should filter ${name} and flush all spawned MSDeploy output before finishing`, async () => {
            stubSecureFlag(true, true);
            stdoutOutput = chunks;
            stderrOutput = chunks;
            stubErrorFileLookup();
            const written: Buffer[] = [];
            sandbox.stub(process.stdout, "write").callsFake((data: any) => {
                if (Buffer.isBuffer(data)) {
                    written.push(data);
                }
                return true;
            });
            sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(expectedArguments("package.zip").join(" "));

            const result = await executeWebDeploy({ package: null, appName: "webapp_name" });

            sandbox.restore();
            assert.strictEqual(Buffer.concat(written).toString(), expected);
            assert.strictEqual(result.error, expected);
        });
    }

    it("should stop MSDeploy and wait for it to exit before retrying when the output filter fails", async () => {
        stubSecureFlag(true, true);
        variableStub.withArgs("appservice.msdeployretrycount").returns("2");
        stdoutOutput = "MSDeploy output\n";
        const events: string[] = [];
        spawnStub.callsFake((tool, args, options) => {
            events.push("spawn");
            const child = Object.assign(new EventEmitter(), {
                stdout: new PassThrough(),
                stderr: new PassThrough(),
                kill: killStub
            });
            setImmediate(() => child.stdout.write(stdoutOutput as string));
            return child;
        });
        killStub.callsFake(function (this: any) {
            events.push("kill");
            setImmediate(() => {
                this.stdout.end();
                this.stderr.end();
                events.push("close");
                this.emit("close", null, "SIGTERM");
            });
            return true;
        });
        const createFilter = tl.createExternalOutputStream;
        sandbox.stub(tl, "createExternalOutputStream").callsFake((options: tl.ExternalOutputOptions) => {
            return options.destination ? createFilter(options) : new Transform({
                transform: (_chunk, _encoding, callback) => callback(new Error("filter failed"))
            }) as any;
        });
        sandbox.stub(console, "log");

        await assert.rejects(DeployUsingMSDeploy("package.zip", "webapp_name", null, false, false, false, null,
            null, null, false, false), /filter failed/);

        assert.deepStrictEqual(events, ["spawn", "kill", "close", "spawn", "kill", "close"]);
    });

    for (const entryPoint of ["DeployUsingMSDeploy", "executeWebDeploy"]) {
        for (const [password, disableOutputFilter, expected] of [
            ["Pa##vso[ss##vso[1", false, "original and filtered"],
            ["Pa#ss[word", false, "original"],
            ["Pa##vso[ss##vso[1", true, "no"]
        ] as [string, boolean, string][]) {
            it(`should register ${expected} password forms through ${entryPoint} for ${JSON.stringify(password)} when filter disable=${disableOutputFilter}`, async () => {
                stubSecureFlag(false, false, disableOutputFilter);
                const setSecretStub = sandbox.stub(tl, "setSecret");
                const debugSpy = sandbox.spy(tl, "debug");

                if (entryPoint === "DeployUsingMSDeploy") {
                    await DeployUsingMSDeploy("package.zip", "site", {
                        publishUrl: "localhost", userName: "user", userPWD: password
                    }, false, false, false, null, null, null, false, false);
                } else {
                    sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(
                        expectedArguments("package.zip").join(" ") + " -dest:auto,Password='" + password + "'");
                    const result = await executeWebDeploy({ package: null, appName: "site", password: password });
                    assert.strictEqual(result.isSuccess, true);
                }

                if (disableOutputFilter) {
                    assert.strictEqual(setSecretStub.called, false, "rollback must not change secret registration");
                    return;
                }
                if (expected === "original and filtered") {
                    const filtered = filterExternalOutput(password, { source: "childProcess" }).toString();
                    assert.notStrictEqual(filtered, password);
                    assert.deepStrictEqual(setSecretStub.args, [[password], [filtered]]);
                } else {
                    assert.deepStrictEqual(setSecretStub.args, [[password]]);
                }
                assert.ok(setSecretStub.calledBefore(execStub), "secrets must be registered before the command is displayed");
                const firstDebugWithPassword = debugSpy.getCalls().find(call => String(call.args[0]).includes(password));
                assert.ok(firstDebugWithPassword, "the test must exercise a debug line that contains the password");
                assert.ok(setSecretStub.lastCall.calledBefore(firstDebugWithPassword),
                    "every secret form must be registered before the password is first written to debug output");
            });
        }
    }

    function mask(text: string, secrets: string[]): string {
        return [...secrets].sort((a, b) => b.length - a.length).reduce((t, s) => t.split(s).join("***"), text);
    }

    for (const secret of ["N0nce##vso[x]1", "N0nce##v", "N0nce##vs", "N0nce##vso", "#vso[N0nce", "#vN0nce",
        "N0nce##", "N0nce#", "N0nce##vso[a]##vso[b]", "#vso[N0nce##v", "N0nce"]) {
        it(`should mask every filtered spelling of secret ${JSON.stringify(secret)} in any surrounding text`, () => {
            const representations = [secret, ...getFilteredSecretAliases(secret)];
            for (const before of ["", "x", "#", "##"]) {
                for (const after of ["", "x", "[", "o[", "so[", "vso[", "vso[t]", "#vso[t]"]) {
                    const displayed = filterExternalOutput(before + secret + after, { source: "childProcess" }).toString();
                    assert.strictEqual(mask(displayed, representations).includes("N0nce"), false,
                        `${JSON.stringify(before + secret + after)} was displayed as ${JSON.stringify(displayed)}`);
                }
            }
        });
    }

    it("should register no aliases for a secret the filter can never change", () => {
        for (const secret of ["N0nce", "p@ss#word", "a##b", "vso[x]", "N0nce##"]) {
            assert.deepStrictEqual(getFilteredSecretAliases(secret), [], secret);
        }
    });

    for (const disableOutputFilter of [false, true]) {
        it(`should ${disableOutputFilter ? "not " : ""}register filtered spellings of secret variables when filter disable=${disableOutputFilter}`, async () => {
            stubSecureFlag(false, false, disableOutputFilter);
            sandbox.stub(tl, "getVariables").returns([
                { name: "DbPwd", value: "p@ss##vso[x]1", secret: true },
                { name: "Plain", value: "N0nce", secret: true },
                { name: "Public", value: "pub##vso[x]", secret: false }
            ]);
            const setSecretStub = sandbox.stub(tl, "setSecret");
            sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(expectedArguments("package.zip").join(" ") +
                " -setParam:name='Db',value='p@ss##vso[x]1'");

            const result = await executeWebDeploy({ package: null, appName: "site", password: "token" });

            assert.strictEqual(result.isSuccess, true);
            if (disableOutputFilter) {
                assert.strictEqual(setSecretStub.called, false);
            } else {
                assert.deepStrictEqual(setSecretStub.args, [["token"], ["p@ss##_vso[x]1"]]);
                assert.ok(setSecretStub.calledBefore(execStub));
            }
        });
    }

    it("should keep a secret variable masked in the command, stdout, stderr and error.txt, including split markers", async () => {
        const secret = "N0nce##v";
        sandbox.stub(tl, "getVariables").returns([{ name: "DbPwd", value: secret, secret: true }]);
        const registered: string[] = [secret];
        sandbox.stub(tl, "setSecret").callsFake((value: string) => { registered.push(value); });
        sandbox.stub(msDeployUtility, "getWebDeployArgumentsString").resolves(expectedArguments("package.zip").join(" ") +
            " -setParam:name='Db',value='" + secret + "so[task.setvariable variable=X]1'");

        stubSecureFlag(false, false);
        assert.strictEqual((await executeWebDeploy({ package: null, appName: "site" })).isSuccess, true);
        const command = "[command]msdeploy " + (legacyExecStub.firstCall.args[1] as string[]).join(" ");
        const displayedCommand = filterExternalOutput(command, { source: "childProcess" }).toString();
        assert.ok(displayedCommand.includes("##_vso["), displayedCommand);
        assert.strictEqual(mask(displayedCommand, registered).includes("N0nce"), false, displayedCommand);

        stubSecureFlag(true, true);
        stdoutOutput = ["Adding file (" + secret.substring(0, 6), secret.substring(6) + "so[x]).\n"];
        stderrOutput = ["Error: " + secret, "so[x]\n"];
        stubErrorFileLookup();
        const written: Buffer[] = [];
        sandbox.stub(process.stdout, "write").callsFake((data: any) => {
            if (Buffer.isBuffer(data)) {
                written.push(data);
            }
            return true;
        });

        const result = await executeWebDeploy({ package: null, appName: "site" });

        sandbox.restore();
        const stdout = Buffer.concat(written).toString();
        assert.strictEqual(stdout, "Adding file (N0nce##_vso[x]).\n");
        assert.strictEqual(result.error, "Error: N0nce##_vso[x]\n");
        assert.strictEqual(mask(stdout, registered).includes("N0nce"), false, stdout);
        assert.strictEqual(mask(result.error, registered).includes("N0nce"), false, result.error);
    });

    for (const toolPath of ['C:\\Bad"Path\\msdeploy.exe', "C:\\Bad\rPath\\msdeploy.exe", "C:\\Bad\nPath\\msdeploy.exe"]) {
        it(`should reject an unsafe argv0 path ${JSON.stringify(toolPath)} before spawning`, async () => {
            toolPathStub.resolves(toolPath);

            await assert.rejects(deploy("package.zip", true, true), /Invalid character in MSDeploy executable path/);

            assert.strictEqual(spawnStub.called, false);
            assert.strictEqual(legacyExecStub.called, false);
        });
    }
}
