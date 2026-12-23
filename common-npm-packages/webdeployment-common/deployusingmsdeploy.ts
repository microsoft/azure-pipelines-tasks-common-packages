import tl = require('azure-pipelines-task-lib/task');
import { IExecOptions } from 'azure-pipelines-task-lib/toolrunner';
import fs = require('fs');
import path = require('path');
import stream = require('stream');
import { spawn } from 'child_process';

import { copySetParamFileIfItExists, isMSDeployPackage } from './utility'; 
import { 
    WebDeployArguments, 
    WebDeployResult, 
    getMSDeployFullPath, 
    getWebDeployArgumentsString, 
    getWebDeployErrorCode,
    getMSDeployCmdArgs,
    redirectMSDeployErrorToConsole,
    getSpaceSafeToolPath,
    ERROR_FILE_NAME
} from './msdeployutility';

const DEFAULT_RETRY_COUNT = 3;

/**
 * Executes Web Deploy command
 *
 * @param   webDeployPkg                   Web deploy package
 * @param   webAppName                      web App Name
 * @param   publishingProfile               Azure RM Connection Details
 * @param   removeAdditionalFilesFlag       Flag to set DoNotDeleteRule rule
 * @param   excludeFilesFromAppDataFlag     Flag to prevent App Data from publishing
 * @param   takeAppOfflineFlag              Flag to enable AppOffline rule
 * @param   virtualApplication              Virtual Application Name
 * @param   setParametersFile               Set Parameter File path
 * @param   additionalArguments             Arguments provided by user
 *
 */
export async function DeployUsingMSDeploy(webDeployPkg, webAppName, publishingProfile, removeAdditionalFilesFlag,
        excludeFilesFromAppDataFlag, takeAppOfflineFlag, virtualApplication, setParametersFile, additionalArguments, isFolderBasedDeployment, useWebDeploy, authType?: string) {

    registerExternalOutputSecret(publishingProfile && publishingProfile.userPWD);
    var msDeployPath = await getMSDeployFullPath();
    var msDeployDirectory = msDeployPath.slice(0, msDeployPath.lastIndexOf('\\') + 1);
    var pathVar = process.env.PATH;
    var copiedSetParametersFile: string = null;

    try {
        process.env.PATH = msDeployDirectory + ";" + process.env.PATH;

        setParametersFile = copySetParamFileIfItExists(setParametersFile);
        copiedSetParametersFile = setParametersFile;
        var setParametersFileName = null;

        if(setParametersFile != null) {
            setParametersFileName = setParametersFile.slice(setParametersFile.lastIndexOf('\\') + 1, setParametersFile.length);
        }
        var isParamFilePresentInPackage = isFolderBasedDeployment ? false : await isMSDeployPackage(webDeployPkg);

        var msDeployCmdArgs = getMSDeployCmdArgs(webDeployPkg, webAppName, publishingProfile, removeAdditionalFilesFlag,
            excludeFilesFromAppDataFlag, takeAppOfflineFlag, virtualApplication, setParametersFileName, additionalArguments, isParamFilePresentInPackage, isFolderBasedDeployment,
            useWebDeploy, authType);

        var retryCountParam = tl.getVariable("appservice.msdeployretrycount");
        var retryCount = (retryCountParam && !(isNaN(Number(retryCountParam)))) ? Number(retryCountParam): DEFAULT_RETRY_COUNT;

        while(true) {
            try {
                retryCount -= 1;
                await executeMSDeploy(msDeployCmdArgs, msDeployPath);
                break;
            }
            catch (error) {
                if(retryCount == 0) {
                    throw error;
                }
                console.log(error);
                console.log(tl.loc('RetryToDeploy'));
            }
        }
        if(publishingProfile != null) {
            console.log(tl.loc('PackageDeploymentSuccess'));
        }
    }
    catch (error) {
        tl.error(tl.loc('PackageDeploymentFailed'));
        tl.debug(JSON.stringify(error));
        redirectMSDeployErrorToConsole();
        throw Error(error.message);
    }
    finally {
        process.env.PATH = pathVar;
        if(copiedSetParametersFile != null) {
            tl.rmRF(copiedSetParametersFile);
        }
    }
}


export async function executeWebDeploy(webDeployArguments: WebDeployArguments): Promise<WebDeployResult> {
    registerExternalOutputSecret(webDeployArguments.password);
    const args = await getWebDeployArgumentsString(webDeployArguments);
    const originalPathVar = process.env.PATH;
    try {
        const msDeployPath: string = await getMSDeployFullPath();
        const msDeployDirectory = msDeployPath.slice(0, msDeployPath.lastIndexOf('\\') + 1);
        process.env.PATH = msDeployDirectory + ";" + process.env.PATH;
        await executeMSDeploy(args, msDeployPath);
        return {
            isSuccess: true
        } as WebDeployResult;
    }
    catch (exception) {
        tl.debug(JSON.stringify(exception));
        const msDeployErrorFilePath = tl.getVariable('System.DefaultWorkingDirectory') + '\\' + 'error.txt';
        const errorFileContent = tl.exist(msDeployErrorFilePath) ? fs.readFileSync(msDeployErrorFilePath, 'utf-8') : "";
        return {
            isSuccess: false,
            error: errorFileContent,
            errorCode: getWebDeployErrorCode(errorFileContent)
        } as WebDeployResult;
    }
    finally {
        process.env.PATH = originalPathVar;
    }
}

// While the output filter is on, mask every spelling of the credential the log can show: the original
// value and the filtered spelling ("##vso[" rewritten to "##_vso["). With the filter disabled this is
// a no-op, so rollback restores the previous behavior exactly.
export function registerExternalOutputSecret(secret: string): void {
    if (!secret || tl.getPipelineFeature('DisableWebDeploymentExternalOutputFilter')) {
        return;
    }
    tl.setSecret(secret);
    if (secret.indexOf('##vso[') >= 0) {
        tl.setSecret(secret.split('##vso[').join('##_vso['));
    }
}

function argStringToArray(argString): string[] {
    var args = [];
    var inQuotes = false;
    var escaped = false;
    var arg = '';
    var append = function (c) {
        // we only escape double quotes.
        if (escaped && c !== '"') {
            arg += '\\';
        }
        arg += c;
        escaped = false;
    };
    for (var i = 0; i < argString.length; i++) {
        var c = argString.charAt(i);
        if (c === '"') {
            if (!escaped) {
                inQuotes = !inQuotes;
            }
            else {
                append(c);
            }
            continue;
        }
        if (c === "\\" && inQuotes) {
            if(escaped) {
                append(c);
            }
            else {
                escaped = true;
            }

            continue;
        }
        if (c === ' ' && !inQuotes) {
            if (arg.length > 0) {
                args.push(arg);
                arg = '';
            }
            continue;
        }
        append(c);
    }
    if (arg.length > 0) {
        args.push(arg.trim());
    }
    return args;
}

async function executeMSDeploy(msDeployCmdArgs: string, msDeployFullPath: string): Promise<any> {
    return new Promise<any>(async (resolve, reject) => {
        const errorFile = path.join(tl.getVariable('System.DefaultWorkingDirectory'), ERROR_FILE_NAME);
        const fd = fs.openSync(errorFile, "w");
        const errorStream = fs.createWriteStream("", { fd: fd });
        // Default false => MSDeploy output is filtered for ##vso[ markers. Set true only to roll back.
        const filterExternalOutput = !tl.getPipelineFeature('DisableWebDeploymentExternalOutputFilter');

        let msDeployError = null;

        errorStream.on('finish', async () => {
            if (msDeployError) {
                reject(msDeployError);
            }
        });

        try {
            const secureInvocationEnabled = tl.getPipelineFeature('SecureMSDeployCommandExecution');
            // Depends on SecureMSDeployCommandExecution; see the README rollout matrix.
            const compatibilityFixEnabled = secureInvocationEnabled &&
                tl.getPipelineFeature('WebDeploymentCompatibilityFixEnabled');
            if (!compatibilityFixEnabled) {
                tl.debug("the argument string is:");
                tl.debug(msDeployCmdArgs);
                tl.debug("converting the argument string into an array of arguments");
            }
            const msDeployCmdArgsArray = argStringToArray(msDeployCmdArgs);
            if (!compatibilityFixEnabled) {
                tl.debug("the array of arguments is:");
                for (let i = 0; i < msDeployCmdArgsArray.length; i++) {
                    tl.debug("arg#" + i + ": " + msDeployCmdArgsArray[i]);
                }
            }
            if (compatibilityFixEnabled) {
                await executeSecureMSDeploy(msDeployFullPath, msDeployCmdArgsArray, errorStream, filterExternalOutput);
            } else {
                let options: IExecOptions;
                let toolPath: string;
                if (secureInvocationEnabled) {
                    toolPath = getSpaceSafeToolPath(msDeployFullPath);
                    if (toolPath.indexOf(' ') >= 0) {
                        console.log('##vso[telemetry.publish area=TaskHub;feature=AzureRmWebAppDeployment]' +
                            JSON.stringify({ event: 'SecureMSDeployCommandExecution', outcome: 'SpaceFreeToolPathUnavailable' }));
                        throw new Error('Secure MSDeploy execution could not resolve a space-free path for msdeploy.exe. ' +
                            'The deployment was stopped instead of falling back to shell-based execution.');
                    }
                    options = {
                        failOnStdErr: true,
                        errStream: errorStream,
                        windowsVerbatimArguments: true,
                        ...(filterExternalOutput ? { externalOutput: { source: 'childProcess' } } : {})
                    };
                } else {
                    options = {
                        failOnStdErr: true,
                        errStream: errorStream,
                        windowsVerbatimArguments: true,
                        shell: true,
                        ...(filterExternalOutput ? { externalOutput: { source: 'childProcess' } } : {})
                    };
                    toolPath = "msdeploy";
                }
                await tl.exec(toolPath, msDeployCmdArgsArray, options);
            }
            resolve("Azure App service successfully deployed");
        } catch (error) {
            msDeployError = error;
        } finally {
            errorStream.end();
        }
    });
}

function executeSecureMSDeploy(toolPath: string, args: string[], errorStream: fs.WriteStream, filterExternalOutput: boolean): Promise<void> {
    if (/["\r\n]/.test(toolPath)) {
        throw new Error('Invalid character in MSDeploy executable path: double quotes and newlines are not allowed.');
    }

    return new Promise<void>((resolve, reject) => {
        // MSDeploy parses the raw command line. Quote only argv0, not complete arguments containing spaces.
        const child = spawn(toolPath, args, {
            argv0: '"' + toolPath + '"',
            windowsVerbatimArguments: true,
            shell: false
        });
        let wroteToStdErr = false;
        let streamError: Error = null;
        const filterStreams: stream.Readable[] = [];
        if (filterExternalOutput) {
            // Fail closed, but only settle after the child exits so a retry cannot overlap a running MSDeploy.
            const failAfterExit = (error: Error) => {
                if (!streamError) {
                    streamError = error;
                    child.kill();
                }
            };
            const stdoutFilter = tl.createExternalOutputStream({ source: 'childProcess' });
            const stderrFilter = tl.createExternalOutputStream({ source: 'childProcess', destination: errorStream });
            filterStreams.push(stdoutFilter, stderrFilter);
            stdoutFilter.on('error', failAfterExit);
            stderrFilter.on('error', failAfterExit);
            child.stdout.on('error', failAfterExit);
            child.stderr.on('error', failAfterExit);
            child.stdout.pipe(stdoutFilter);
            child.stderr.on('data', () => { wroteToStdErr = true; });
            child.stderr.pipe(stderrFilter);
        } else {
            child.stdout.on('data', (data: Buffer) => process.stdout.write(data));
            child.stderr.on('data', (data: Buffer) => {
                wroteToStdErr = true;
                errorStream.write(data);
            });
            child.stdout.on('error', reject);
            child.stderr.on('error', reject);
        }
        // Spawn errors include spawnargs; do not propagate credential-bearing metadata to task logs.
        child.on('error', (error: Error) => reject(new Error(error.message)));
        const settle = (code: number | null, signal: string | null) => {
            if (streamError) {
                reject(streamError);
            } else if (signal) {
                reject(new Error(`MSDeploy was terminated by signal ${signal}.`));
            } else if (code !== 0) {
                reject(new Error(`MSDeploy exited with code ${code}.`));
            } else if (wroteToStdErr) {
                reject(new Error('MSDeploy wrote to stderr.'));
            } else {
                resolve();
            }
        };
        child.on('close', (code: number | null, signal: string | null) => {
            if (filterStreams.length === 0) {
                settle(code, signal);
                return;
            }
            // Ensure filtered bytes reach their destinations before the caller ends errorStream.
            Promise.all(filterStreams.map(s => s.readableEnded || s.destroyed ? null :
                new Promise(r => { s.once('end', r); s.once('close', r); s.once('error', r); })))
                .then(() => settle(code, signal));
        });
    });
}
