import * as assert from "assert";
import * as ltx from "ltx";
import * as mocker from "azure-pipelines-task-lib/lib-mocker";
import { INuGetXmlHelper } from "../../nuget/INuGetXmlHelper";
import { InternalAuthInfo, IPackageSourceBase, IPackageSource, NuGetExtendedAuthInfo } from "../../nuget/Authentication";

class MockedTask {
    private _proxyUrl: string;
    private _proxyUsername: string;
    private _proxyPassword: string;
    private _proxyBypass: string;

    public debug(message: string) { }
    public loc(message: string): string { return message; }

    public setMockedValues(proxyUrl?: string, proxyUsername?: string, proxyPassword?: string, proxyBypass?: string) {
        this._proxyUrl = proxyUrl;
        this._proxyUsername = proxyUsername;
        this._proxyPassword = proxyPassword;
        this._proxyBypass = proxyBypass;
    }

    public getVariable(name: string) {
        switch (name.toLowerCase()) {
            case "agent.proxyurl":
                return this._proxyUrl;
            case "agent.proxyusername":
                return this._proxyUsername;
            case "agent.proxypassword":
                return this._proxyPassword;
            case "agent.proxybypasslist":
                return this._proxyBypass;
            case "task.displayname":
                return "NuGet Test"
            default:
                return undefined;
        }
    }

    public setResourcePath(path) {
        return;
    }
}

var mockedTask: MockedTask = new MockedTask();
var mockedProxy: string = "http://proxy/";
var mockedUsername: string = "mockedUsername";
var mockedPassword: string = "mockedPassword";
mocker.registerMock("azure-pipelines-task-lib/task", mockedTask);

export function nugetcommon() {
    beforeEach(() => {
        mocker.enable({
            useCleanCache: true,
            warnOnReplace: false,
            warnOnUnregistered: false
        });
    });

    afterEach(() => {
        mocker.disable();
    });

    it("No HTTP_PROXY", (done: MochaDone) => {
        mockedTask.setMockedValues();
        let ngToolRunner = require("../../nuget/NuGetToolRunner");

        let httpProxy: string = ngToolRunner.getNuGetProxyFromEnvironment();
        assert.strictEqual(httpProxy, undefined);

        done();
    });

    it("Finds HTTP_PROXY", (done: MochaDone) => {
        mockedTask.setMockedValues(mockedProxy);
        let ngToolRunner = require("../../nuget/NuGetToolRunner");

        let httpProxy: string = ngToolRunner.getNuGetProxyFromEnvironment();
        assert.strictEqual(httpProxy, mockedProxy);

        done();
    });

    it("Finds HTTP_PROXYUSERNAME", (done: MochaDone) => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername);
        let ngToolRunner = require("../../nuget/NuGetToolRunner");

        let httpProxy: string = ngToolRunner.getNuGetProxyFromEnvironment();
        assert.strictEqual(httpProxy, `http://${mockedUsername}@proxy/`);

        done();
    });

    it("Finds HTTP_PROXYPASSWORD", (done: MochaDone) => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword);
        let ngToolRunner = require("../../nuget/NuGetToolRunner");

        let httpProxy: string = ngToolRunner.getNuGetProxyFromEnvironment();
        assert.strictEqual(httpProxy, `http://${mockedUsername}:${mockedPassword}@proxy/`);

        done();
    });

    it("getSourcesFromTempNuGetConfig sets isInternal", (done: MochaDone) => {
        let packageSourceBase: IPackageSourceBase[];
        mocker.registerMock("./Utility", {
            getSourcesFromNuGetConfig: () => packageSourceBase
        });

        let ngConfig = require("../../nuget/NuGetConfigHelper2");

        packageSourceBase = [
            { feedName: "SourceName", feedUri: "http://source/foo" },
            { feedName: "SourceCredentials", feedUri: "http://credentials/foo" }
        ];

        let intAuthInfo = new InternalAuthInfo(
            ["http://credentials", "http://other"],
            "",
            "",
            true
        );
        let authInfo = new NuGetExtendedAuthInfo(intAuthInfo);
        let configHelper = new ngConfig.NuGetConfigHelper2("nuget.exe", "nuget.config", authInfo, {}, "temp", false);

        let sources: IPackageSource[] = configHelper.getSourcesFromTempNuGetConfig();
        assert.strictEqual(sources.length, 2);
        assert.strictEqual(sources[0].feedName, "SourceName");
        assert.strictEqual(sources[0].isInternal, false);
        assert.strictEqual(sources[1].feedName, "SourceCredentials");
        assert.strictEqual(sources[1].isInternal, true);
        done();
    });

    it("getSourcesFromNuGetConfig gets sources", (done: MochaDone) => {
        let configFile: string;
        mocker.registerMock("fs", {
            readFileSync: () => configFile
        });

        let ngutil = require("../../nuget/Utility");

        configFile = `
<?xml version="1.0" encoding="utf-8"?>
<configuration>
    <packageSources>
        <add key="NameOnly"/>  
        <add key="SourceName" value="http://source/"/>
        <add value="ValueOnly"/>
        <add key="SourceCredentials" value="http://credentials"/>
    </packageSources>
    <packageSourceCredentials>
        <SourceCredentials>
            <add key="Username" value="foo"/>
            <add key="ClearTextPassword" value="bar"/>
        </SourceCredentials>
    </packageSourceCredentials>
</configuration>
`;

        let sources: IPackageSourceBase[] = ngutil.getSourcesFromNuGetConfig("nuget.config");
        assert.strictEqual(sources.length, 2);
        assert.strictEqual(sources[0].feedName, "SourceName");
        assert.strictEqual(sources[0].feedUri, "http://source/");
        assert.strictEqual(sources[1].feedName, "SourceCredentials");
        assert.strictEqual(sources[1].feedUri, "http://credentials");
        done();
    });

    it("getSourcesFromNuGetConfig recognises package.config files", (done: MochaDone) => {
        let configFile: string;
        mocker.registerMock("fs", {
            readFileSync: () => configFile
        });

        let ngutil = require("../../nuget/Utility");

        configFile = `
<?xml version="1.0" encoding="utf-8"?>
<packages>
  <package id="jQuery" version="3.1.1" targetFramework="net46" />
  <package id="NLog" version="4.3.10" targetFramework="net46" />
</packages>
`;

        assert.throws(() => ngutil.getSourcesFromNuGetConfig("nuget.config"), /NGCommon_NuGetConfigIsPackagesConfig/);
        done();
    });

    it("getSourcesFromNuGetConfig recognises invalid nuget.config files", (done: MochaDone) => {
        let configFile: string;
        mocker.registerMock("fs", {
            readFileSync: () => configFile
        });

        let ngutil = require("../../nuget/Utility");

        configFile = `
<?xml version="1.0" encoding="utf-8"?>
<foo />
`;
        assert.throws(() => ngutil.getSourcesFromNuGetConfig("nuget.config"), /NGCommon_NuGetConfigIsInvalid/);

        configFile = `
not xml
`;
        assert.throws(() => ngutil.getSourcesFromNuGetConfig("nuget.config"), /NGCommon_NuGetConfigIsInvalid/);
        done();
    });

    it("NuGetXmlHelper adds source to NuGetConfig", (done: MochaDone) => {
        let configFile: string;
        mocker.registerMock("fs", {
            readFileSync: () => configFile,
            writeFileSync: (path, content) => { configFile = content; }
        });

        let nugetXmlHelper = require("../../nuget/NuGetXmlHelper");
        let helper: INuGetXmlHelper = new nugetXmlHelper.NuGetXmlHelper();

        configFile = "<configuration/>";
        helper.AddSourceToNuGetConfig("SourceName", "http://source/");
        assert.strictEqual(
            configFile,
            '<configuration><packageSources><add key="SourceName" value="http://source/"/></packageSources></configuration>',
            'Helper should have added the "SourceName" source');

        helper.AddSourceToNuGetConfig("SourceCredentials", "http://credentials", "foo", "bar");
        assert.strictEqual(
            configFile,
            '<configuration><packageSources><add key="SourceName" value="http://source/"/><add key="SourceCredentials" value="http://credentials"/></packageSources><packageSourceCredentials><SourceCredentials><add key="Username" value="foo"/><add key="ClearTextPassword" value="bar"/><add key="ValidAuthenticationTypes" value="basic"/></SourceCredentials></packageSourceCredentials></configuration>',
            'Helper should have added the "SourceCredentials" source with credentials');

        helper.RemoveSourceFromNuGetConfig("SourceCredentials");
        assert.strictEqual(
            configFile,
            '<configuration><packageSources><add key="SourceName" value="http://source/"/></packageSources><packageSourceCredentials/></configuration>',
            'Helper should have removed the "SourceCredentials" source and its credentials');

        assert.throws(() => helper.SetApiKeyInNuGetConfig("http://ApiKeySource/", "ApiKey"), "SetApiKey should throw as it is not currently supported");

        done();
    });

    it("NuGetXmlHelper correctly encodes element names", (done: MochaDone) => {
        let configFile: string;
        mocker.registerMock("fs", {
            readFileSync: () => configFile,
            writeFileSync: (path, content) => { configFile = content; }
        });

        let nugetXmlHelper = require("../../nuget/NuGetXmlHelper");
        let helper: INuGetXmlHelper = new nugetXmlHelper.NuGetXmlHelper();

        configFile = "<configuration/>";
        helper.AddSourceToNuGetConfig("1Feed", "http://credentials", "foo", "bar");
        assert.strictEqual(
            configFile,
            '<configuration><packageSources><add key="1Feed" value="http://credentials"/></packageSources><packageSourceCredentials><_x0031_Feed><add key="Username" value="foo"/><add key="ClearTextPassword" value="bar"/><add key="ValidAuthenticationTypes" value="basic"/></_x0031_Feed></packageSourceCredentials></configuration>',
            'Helper should have added the "1Feed" source with credentials');
        helper.RemoveSourceFromNuGetConfig("1Feed");

        helper.AddSourceToNuGetConfig("Feed with spaces and :", "http://credentials", "foo", "bar");
        assert.strictEqual(
            configFile,
            '<configuration><packageSources><add key="Feed with spaces and :" value="http://credentials"/></packageSources><packageSourceCredentials><Feed_x0020_with_x0020_spaces_x0020_and_x0020__x003a_><add key="Username" value="foo"/><add key="ClearTextPassword" value="bar"/><add key="ValidAuthenticationTypes" value="basic"/></Feed_x0020_with_x0020_spaces_x0020_and_x0020__x003a_></packageSourceCredentials></configuration>',
            'Helper should have added the "Feed with spaces" source with credentials');
        helper.RemoveSourceFromNuGetConfig("Feed with spaces");

        done();
    });

    describe("NuGetExeXmlHelper credential substitution", () => {
        const sourceName = "1 Team & _x0020_";
        const encodedName = "_x0031__x0020_Team_x0020__x0026__x0020__x005F_x0020_";
        const sourceUrl = "https://packages.example/feed";
        const existingMarker = "password-733b11bd-d341-40d8-afcf-b32d5ce6f23a";
        const actualPassword = `dummy&<"'$&`;
        let cliConfig: string;
        let configFile: string;

        function addSource(root: string, updateConfig?: (config: ltx.Element, tempPassword: string) => void,
            addMarkerComment = false): void {
            mocker.registerMock("fs", {
                readFileSync: () => configFile,
                writeFileSync: (_path: string, contents: string) => { configFile = contents; }
            });
            mocker.registerMock("./NuGetToolRunner2", {
                createNuGetToolRunner: () => {
                    const args: string[] = [];
                    return {
                        arg: (value: string) => { args.push(value); },
                        execSync: () => {
                            const tempPassword = args[args.indexOf("-Password") + 1];
                            const config = new ltx.Element(root);
                            config.c("config").c("add", { key: "http_proxy", value: existingMarker });
                            const sources = config.c("packageSources");
                            sources.c("add", { key: "Other", value: `https://packages.example/${existingMarker}` });
                            sources.c("add", { key: existingMarker, value: "https://packages.example/other" });
                            sources.c("add", { key: sourceName, value: sourceUrl });
                            config.c("packageSourceCredentials").c(encodedName)
                                .c("add", { key: "ClearTextPassword", value: tempPassword });
                            updateConfig?.(config, tempPassword);
                            const markerComment = addMarkerComment ? `<!-- ${tempPassword} -->` : `<!-- ${existingMarker} -->`;
                            configFile = cliConfig = `${markerComment}${config.toString()}`;
                        }
                    };
                }
            });

            try {
                const { NuGetExeXmlHelper } = require("../../nuget/NuGetExeXmlHelper");
                const helper = new NuGetExeXmlHelper("nuget.exe", "nuget.config", null, null);
                helper.AddSourceToNuGetConfig(sourceName, sourceUrl, "user", actualPassword);
            } finally {
                mocker.deregisterMock("./NuGetToolRunner2");
                mocker.deregisterMock("fs");
            }
        }

        for (const root of ["configuration", "Configuration"]) {
            it(`updates only the intended credential under <${root}>`, () => {
                addSource(root);

                const xml = ltx.parse(configFile);
                const cliXml = ltx.parse(cliConfig);
                assert.strictEqual(xml.name, root);
                assert.strictEqual(xml.getChild("packageSources").toString(), cliXml.getChild("packageSources").toString());
                assert.strictEqual(xml.getChild("config").toString(), cliXml.getChild("config").toString());
                assert.strictEqual(configFile.split("dummy").length - 1, 1);

                const credentials = xml.getChild("packageSourceCredentials").getChild(encodedName).getChildren("add");
                assert.strictEqual(credentials.length, 1);
                assert.strictEqual(credentials[0].attrs.value, actualPassword);
            });
        }

        const duplicateConfigs: Record<string, (config: ltx.Element) => void> = {
            "duplicate sources": config => {
                config.getChild("packageSources").c("add", { key: sourceName, value: sourceUrl });
            },
            "duplicate credential groups": config => {
                config.getChild("packageSourceCredentials").c(encodedName)
                    .c("add", { key: "ClearTextPassword", value: "other-password" });
            },
            "duplicate password fields": config => {
                config.getChild("packageSourceCredentials").getChild(encodedName)
                    .c("add", { key: "ClearTextPassword", value: "other-password" });
            }
        };

        for (const [label, updateConfig] of Object.entries(duplicateConfigs)) {
            it(`updates only the temp password entry with ${label}`, () => {
                addSource("configuration", updateConfig);

                const passwords = ltx.parse(configFile).getChild("packageSourceCredentials").getChildElements()
                    .flatMap(group => group.getChildren("add"))
                    .map(entry => entry.attrs.value);
                assert.deepStrictEqual(passwords.filter(value => value === actualPassword).length, 1);
                assert.ok(!passwords.some(value => value.startsWith("password-")));
                assert.strictEqual(configFile.split("dummy").length - 1, 1);
            });
        }

        it("leaves the CLI output unchanged without the temp password", () => {
            addSource("configuration", config => {
                config.getChild("packageSourceCredentials").getChild(encodedName)
                    .getChild("add").attrs.value = "other-password";
            });
            assert.strictEqual(configFile, cliConfig);
        });

        it("does not substitute when the random marker also appears in a source URL", () => {
            addSource("configuration", (config, tempPassword) => {
                config.getChild("packageSources").getChildren("add")[0].attrs.value += `/${tempPassword}`;
            });
            assert.strictEqual(configFile, cliConfig);
        });

        it("does not substitute when the random marker also appears in a comment", () => {
            addSource("configuration", undefined, true);
            assert.strictEqual(configFile, cliConfig);
        });
    });

    it("getProxyBypassForUri doesn't match regex", () => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword, '["mydomain\.com"]');
        let ngToolRunner = require("../../nuget/NuGetToolRunner2");

        let bypass: string = ngToolRunner.getProxyBypassForUri("http://pkgs.mydomain2.com/registry");
        assert.strictEqual(bypass, undefined);
    });

    it("getProxyBypassForUri matches regex", () => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword, '["mydomain\.com"]');
        let ngToolRunner = require("../../nuget/NuGetToolRunner2");

        let bypass: string = ngToolRunner.getProxyBypassForUri("http://pkgs.mydomain.com/registry");
        assert.strictEqual(bypass, `pkgs.mydomain.com`);
    });

    it("getProxyBypassForUri matches multiple regex", () => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword, '["mydomain\.com", "pkgs\.mydomain\.com", "github\.com"]');
        let ngToolRunner = require("../../nuget/NuGetToolRunner2");

        let bypass: string = ngToolRunner.getProxyBypassForUri("http://pkgs.mydomain.com/registry");
        assert.strictEqual(bypass, `pkgs.mydomain.com`);
    });

    it("getProxyBypassForConfig doesn't match regex", () => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword, '["mydomain\.com", "pkgs\.mydomain\.com", "github\.com"]');

        let packageSourceBase: IPackageSourceBase[];
        mocker.registerMock("./Utility", {
            getSourcesFromNuGetConfig: () => packageSourceBase
        });

        let ngToolRunner = require("../../nuget/NuGetToolRunner2");

        packageSourceBase = [
            { feedName: "Foo", feedUri: "http://pkgs.foo.com/foo" },
            { feedName: "Bar", feedUri: "http://pkgs.bar.com/_reg/" }
        ];

        let bypass: string = ngToolRunner.getProxyBypassForConfig("nuget.config");
        assert.strictEqual(bypass, undefined);
    });

    it("getProxyBypassForConfig matches regex", () => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword, '["foo\.com", "pkgs\.mydomain\.com", "github\.com"]');

        let packageSourceBase: IPackageSourceBase[];
        mocker.registerMock("./Utility", {
            getSourcesFromNuGetConfig: () => packageSourceBase
        });

        let ngToolRunner = require("../../nuget/NuGetToolRunner2");

        packageSourceBase = [
            { feedName: "Foo", feedUri: "http://pkgs.foo.com/foo" },
            { feedName: "Bar", feedUri: "http://pkgs.bar.com/foo" },
            { feedName: "Foo2", feedUri: "http://pkgs.foo.com/foo2/" }
        ];

        let bypass: string = ngToolRunner.getProxyBypassForConfig("nuget.config");
        assert.strictEqual(bypass, `pkgs.foo.com`);
    });

    it("getProxyBypassForConfig matches regex for multiple hostnames", () => {
        mockedTask.setMockedValues(mockedProxy, mockedUsername, mockedPassword, '["foo\.com", "bar\.com"]');

        let packageSourceBase: IPackageSourceBase[];
        mocker.registerMock("./Utility", {
            getSourcesFromNuGetConfig: () => packageSourceBase
        });

        let ngToolRunner = require("../../nuget/NuGetToolRunner2");

        packageSourceBase = [
            { feedName: "Foo", feedUri: "http://pkgs.foo.com/foo" },
            { feedName: "Bar", feedUri: "http://pkgs.bar.com/foo" },
            { feedName: "Foo2", feedUri: "http://pkgs.foo.com/foo2/" }
        ];

        let bypass: string = ngToolRunner.getProxyBypassForConfig("nuget.config");
        assert.strictEqual(bypass, `pkgs.foo.com,pkgs.bar.com`, "NO_PROXY expects a comma separated list of host names");
    });
}
