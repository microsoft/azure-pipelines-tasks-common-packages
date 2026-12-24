import assert = require("assert");
import * as ttm from 'azure-pipelines-task-lib/mock-test';
import * as path from 'path';
import { Writable } from 'stream';
import tl = require('azure-pipelines-task-lib/task');
import { AzureAppService } from '../azure-arm-app-service';
import { AzureAppServiceUtility } from '../azureAppServiceUtility';
import { getMockEndpoint } from './mock_utils';

export function AzureAppServiceUtilityTests(defaultTimeout = 2000) {
    it('azure-app-service-utility AzureAppServiceUtility', function (done: Mocha.Done) {
        this.timeout(defaultTimeout);
        let tp = path.join(__dirname, 'azure-app-service-utility-tests.js');
        let tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);
        let passed: boolean = true;

        tr.runAsync()
            .then(() => {
                assert(tr.succeeded, "azure-app-service-utility-tests should have passed but failed.");
                console.log("\tvalidating getKuduServiceWithoutWarmupInstanceId");
                getKuduServiceWithoutWarmupInstanceId(tr);
                console.log("\tvalidating getKuduServiceWithWarmupInstanceId");
                getKuduServiceWithWarmupInstanceId(tr);
                console.log("\tvalidating getKuduServiceWithEmptyScmUri");
                getKuduServiceWithEmptyScmUri(tr);
                console.log("\tvalidating getAppserviceInstances");
                getAppserviceInstances(tr);
                console.log("\tvalidating getAppserviceInstancesForSlot");
                getAppserviceInstancesForSlot(tr);
                console.log("\tvalidating getAppserviceInstancesEmpty");
                getAppserviceInstancesEmpty(tr);
                done();
            })
            .catch((error) => {
                passed = false;
                console.log(tr.stdout);
                console.log(tr.stderr);
                done(error);
            });
    });

    describe('startup and runtime configuration', () => {
        const originalConsoleLog = console.log;
        const originalWriteExternalOutput = tl.writeExternalOutput;
        let appService: AzureAppService;
        let utility: AzureAppServiceUtility;
        let remoteProperties: {
            linuxFxVersion: string | { value: string };
            appCommandLine: string | { value: string };
        };
        let patchPayloads: string[];
        let consoleOutput: string[];
        let taskOutput: string[];
        let externalOutput: { message: string; options: tl.ExternalOutputOptions }[];

        beforeEach(() => {
            patchPayloads = [];
            consoleOutput = [];
            taskOutput = [];
            externalOutput = [];
            console.log = (...messages: unknown[]) => {
                consoleOutput.push(messages.map(String).join(' '));
            };
            tl.writeExternalOutput = (message, options) => {
                externalOutput.push({ message: message.toString(), options });
            };
            tl.setStdStream(new Writable({
                write(chunk, encoding, callback) {
                    taskOutput.push(chunk.toString());
                    callback();
                }
            }));
            remoteProperties = { linuxFxVersion: 'NODE|20-lts', appCommandLine: 'node server.js' };
            appService = new AzureAppService(getMockEndpoint(), 'resource-group', 'app-service');
            appService.getConfiguration = async () => ({
                id: 'configuration',
                name: 'web',
                type: 'Microsoft.Web/sites/config',
                location: 'test',
                tags: '',
                properties: remoteProperties
            });
            appService.patchConfiguration = async (configuration: unknown) => {
                patchPayloads.push(JSON.stringify(configuration));
            };
            utility = new AzureAppServiceUtility(appService);
        });

        afterEach(() => {
            console.log = originalConsoleLog;
            tl.writeExternalOutput = originalWriteExternalOutput;
            tl.setStdStream(process.stdout);
        });

        it('omits configuration values from output and preserves the exact patch when startup is empty', async () => {
            const startup = 'node server.js --label="##vso[synthetic.configuration]startup-value"\r\nnext-line';
            const runtime = 'NODE|22-lts ##vso[synthetic.configuration]runtime-value';
            remoteProperties.appCommandLine = startup;

            await utility.updateStartupCommandAndRuntimeStack(runtime, '');

            assert.deepStrictEqual(patchPayloads, [
                JSON.stringify({ properties: { linuxFxVersion: runtime, appCommandLine: startup } })
            ]);
            assert.deepStrictEqual(externalOutput, [{
                message: tl.loc('UpdatingAppServiceStartupConfiguration') + '\n',
                options: { source: 'remote', vsoCommandMode: 'blockOnly' }
            }]);
            assert.deepStrictEqual(consoleOutput, [tl.loc('UpdatedAppServiceConfigurationSettings')]);
            const output = [...consoleOutput, ...taskOutput, ...externalOutput.map(entry => entry.message)].join('\n');
            for (const value of [startup, runtime, 'startup-value', 'runtime-value', '##vso[synthetic.configuration]']) {
                assert.strictEqual(output.includes(value), false, 'Configuration values must not appear in update output');
            }
        });

        it('applies an explicit startup override without changing the runtime', async () => {
            await utility.updateStartupCommandAndRuntimeStack('NODE|20-lts', 'node alternate.js');

            assert.deepStrictEqual(patchPayloads, [
                '{"properties":{"linuxFxVersion":"NODE|20-lts","appCommandLine":"node alternate.js"}}'
            ]);
        });

        it('preserves the remote runtime when the runtime input is empty', async () => {
            await utility.updateStartupCommandAndRuntimeStack('', 'node alternate.js');

            assert.deepStrictEqual(patchPayloads, [
                '{"properties":{"linuxFxVersion":"NODE|20-lts","appCommandLine":"node alternate.js"}}'
            ]);
        });

        it('preserves the remote startup command when the startup input is omitted', async () => {
            await utility.updateStartupCommandAndRuntimeStack('NODE|22-lts');

            assert.deepStrictEqual(patchPayloads, [
                '{"properties":{"linuxFxVersion":"NODE|22-lts","appCommandLine":"node server.js"}}'
            ]);
        });

        it('does not patch unchanged configuration or emit an update status', async () => {
            const runtime = 'NODE|20-lts ##vso[synthetic.configuration]runtime-value';
            const startup = 'node server.js --label="##vso[synthetic.configuration]startup-value"';
            remoteProperties = { linuxFxVersion: runtime, appCommandLine: startup };

            await utility.updateStartupCommandAndRuntimeStack(runtime, startup);

            assert.deepStrictEqual(patchPayloads, []);
            assert.deepStrictEqual(externalOutput, []);
            assert.deepStrictEqual(consoleOutput, []);
            const output = taskOutput.join('\n');
            assert(output.includes('Skipped updating App Service configuration because it is unchanged.'));
            for (const value of [runtime, startup, 'runtime-value', 'startup-value', '##vso[synthetic.configuration]']) {
                assert.strictEqual(output.includes(value), false, 'Configuration values must not appear in task output');
            }
        });

        it('does not patch when both inputs fall back to the remote configuration', async () => {
            await utility.updateStartupCommandAndRuntimeStack('', '');

            assert.deepStrictEqual(patchPayloads, []);
            assert.deepStrictEqual(externalOutput, []);
            assert.deepStrictEqual(consoleOutput, []);
        });

        it('unwraps the retained startup value without changing its bytes', async () => {
            const startup = 'node server.js --label="quoted"\r\nnext-line';
            remoteProperties.appCommandLine = { value: startup };

            await utility.updateStartupCommandAndRuntimeStack('NODE|22-lts', '');

            assert.deepStrictEqual(patchPayloads, [
                JSON.stringify({ properties: { linuxFxVersion: 'NODE|22-lts', appCommandLine: startup } })
            ]);
        });

        it('unwraps the retained runtime value', async () => {
            remoteProperties.linuxFxVersion = { value: 'NODE|20-lts' };

            await utility.updateStartupCommandAndRuntimeStack('', 'node alternate.js');

            assert.deepStrictEqual(patchPayloads, [
                '{"properties":{"linuxFxVersion":"NODE|20-lts","appCommandLine":"node alternate.js"}}'
            ]);
        });

        it('propagates configuration read errors without patching or reporting an update', async () => {
            const error = new Error('Configuration read failed');
            appService.getConfiguration = async () => { throw error; };

            await assert.rejects(utility.updateStartupCommandAndRuntimeStack('NODE|22-lts'), actual => actual === error);

            assert.deepStrictEqual(patchPayloads, []);
            assert.deepStrictEqual(externalOutput, []);
            assert.deepStrictEqual(consoleOutput, []);
        });

        it('propagates patch errors without reporting success', async () => {
            const error = new Error('Configuration patch failed');
            appService.patchConfiguration = async () => { throw error; };

            await assert.rejects(utility.updateStartupCommandAndRuntimeStack('NODE|22-lts'), actual => actual === error);

            assert.strictEqual(externalOutput.length, 1);
            assert.deepStrictEqual(consoleOutput, []);
        });
    });
}

function getKuduServiceWithoutWarmupInstanceId(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('KUDU SERVICE CREATED WITHOUT WARMUP INSTANCE ID'),
        'Should have printed: KUDU SERVICE CREATED WITHOUT WARMUP INSTANCE ID');
    assert(tr.stdOutContained('KUDU SCM URI: VALID'),
        'Should have printed: KUDU SCM URI: VALID');
}

function getKuduServiceWithWarmupInstanceId(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('KUDU SERVICE CREATED WITH WARMUP INSTANCE ID: MOCK_INSTANCE_ID_123'),
        'Should have printed: KUDU SERVICE CREATED WITH WARMUP INSTANCE ID: MOCK_INSTANCE_ID_123');
    assert(tr.stdOutContained('KUDU SCM URI WITH COOKIE: VALID'),
        'Should have printed: KUDU SCM URI WITH COOKIE: VALID');
}

function getKuduServiceWithEmptyScmUri(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('KUDU SERVICE FAILED AS EXPECTED FOR EMPTY SCM URI'),
        'Should have printed: KUDU SERVICE FAILED AS EXPECTED FOR EMPTY SCM URI');
}

function getAppserviceInstances(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('APP SERVICE INSTANCES COUNT: 3'),
        'Should have printed: APP SERVICE INSTANCES COUNT: 3');
    assert(tr.stdOutContained('APP SERVICE INSTANCE NAMES: instance-1, instance-2, instance-3'),
        'Should have printed: APP SERVICE INSTANCE NAMES: instance-1, instance-2, instance-3');
}

function getAppserviceInstancesForSlot(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('GET INSTANCES FOR SLOT FAILED AS EXPECTED'),
        'Should have printed: GET INSTANCES FOR SLOT FAILED AS EXPECTED');
}

function getAppserviceInstancesEmpty(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('APP SERVICE INSTANCES EMPTY COUNT: 0'),
        'Should have printed: APP SERVICE INSTANCES EMPTY COUNT: 0');
}
