import * as assert from 'assert';
import { once } from 'events';
import * as fs from 'fs';
import * as http from 'http';
import { Socket } from 'net';
import * as os from 'os';
import * as path from 'path';
import { Writable } from 'stream';
import { format } from 'util';
import * as mocker from 'azure-pipelines-task-lib/lib-mocker';
import * as yaml from 'js-yaml';

export function runDependencyTests() {
    let environment: NodeJS.ProcessEnv;
    let directory: string;
    let output: Writable;
    let taskOutput: string;
    let messages: string[];
    let originalLog: typeof console.log;
    let task: typeof import('azure-pipelines-task-lib/task');
    let libraryDirectory: string;
    const kubeconfig = [
        'apiVersion: v1',
        'kind: Config',
        'current-context: development',
        'clusters:',
        '- name: cluster',
        '  cluster:',
        '    server: https://cluster.example.test',
        'contexts:',
        '- name: production',
        '  context:',
        '    cluster: cluster',
        '    user: user',
        'users:',
        '- name: user',
        '  user:',
        '    token: test-token'
    ].join('\n');

    before(() => {
        const previousEnvironment = { ...process.env };
        libraryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'utility-common-task-lib-'));
        try {
            prepareEnvironment(libraryDirectory);
            process.env.ENDPOINT_AUTH_SYSTEMVSSCONNECTION = JSON.stringify({
                scheme: 'OAuth',
                parameters: { AccessToken: 'test-access-token' }
            });
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_CONTEXT_KUBECONFIG = kubeconfig;
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_CONTEXT_CLUSTERCONTEXT = 'production';
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_NO_CONTEXT_KUBECONFIG = kubeconfig;
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_INVALID_KUBECONFIG = 'contexts: [';
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_INVALID_CLUSTERCONTEXT = 'production';
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_SERVICEACCOUNTCERTIFICATE = 'test-ca-data';
            process.env.ENDPOINT_AUTH_PARAMETER_TEST_APITOKEN = Buffer.from('test-api-token').toString('base64');
            // Task-lib initializes a process-wide vault and exception handlers only once.
            task = require('azure-pipelines-task-lib/task');
        } finally {
            restoreEnvironment(previousEnvironment);
        }
    });

    after(() => {
        fs.rmSync(libraryDirectory, { recursive: true, force: true });
    });

    beforeEach(() => {
        environment = { ...process.env };
        originalLog = console.log;
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'utility-common-dependencies-'));
        taskOutput = '';
        messages = [];
        output = new Writable({
            write(chunk, encoding, callback) {
                taskOutput += chunk.toString();
                callback();
            }
        });
        prepareEnvironment(directory);
        console.log = (...args: unknown[]) => messages.push(format(...args));
        mocker.enable({ useCleanCache: true, warnOnUnregistered: false });
        task.setStdStream(output);
        task.setErrStream(output);
        mocker.registerMock('azure-pipelines-task-lib/task', task);
    });

    afterEach(() => {
        console.log = originalLog;
        task.setStdStream(process.stdout);
        task.setErrStream(process.stderr);
        mocker.deregisterAll();
        mocker.disable();
        restoreEnvironment(environment);
        output.destroy();
        fs.rmSync(directory, { recursive: true, force: true });
    });

    function prepareEnvironment(tempDirectory: string) {
        for (const key of Object.keys(process.env)) {
            if (/^(INPUT_|ENDPOINT_|SECRET_|SECUREFILE_|VSTS_|AGENT_(PROXY|CAINFO|CLIENTCERT|SKIPCERTVALIDATION)|HTTP_PROXY$|HTTPS_PROXY$)/i.test(key)) {
                delete process.env[key];
            }
        }
        delete process.env.COMMAND_CORRELATION_ID;
        process.env.AGENT_VERSION = '3.0.0';
        process.env.AGENT_TEMPDIRECTORY = tempDirectory;
        process.env.AGENT_TOOLSDIRECTORY = path.join(tempDirectory, 'cache');
        process.env.SYSTEM_DEBUG = 'true';
        process.env.NO_PROXY = '127.0.0.1';
    }

    function restoreEnvironment(previousEnvironment: NodeJS.ProcessEnv) {
        for (const key of Object.keys(process.env)) {
            if (!(key in previousEnvironment)) {
                delete process.env[key];
            }
        }
        Object.assign(process.env, previousEnvironment);
    }

    describe('Task SDK authentication', () => {
        it('reads the OAuth endpoint token and registers it as a secret', () => {
            const accessToken: typeof import('../accesstoken') = require('../accesstoken');

            assert.strictEqual(accessToken.getSystemAccessToken(), 'test-access-token');
            assert.match(taskOutput, /##vso\[task\.setsecret\]test-access-token/);
        });

        it('warns without returning or registering a non-OAuth token', () => {
            const basicTask: typeof task = {
                ...task,
                getEndpointAuthorization: () => ({
                    scheme: 'Basic',
                    parameters: { AccessToken: 'not-an-oauth-token' }
                })
            };
            mocker.deregisterMock('azure-pipelines-task-lib/task');
            mocker.registerMock('azure-pipelines-task-lib/task', basicTask);
            const accessToken: typeof import('../accesstoken') = require('../accesstoken');

            assert.strictEqual(accessToken.getSystemAccessToken(), '');
            assert.match(taskOutput, /##vso\[task\.issue type=warning;/);
            assert.doesNotMatch(taskOutput, /##vso\[task\.setsecret\]/);
        });
    });

    describe('Archive task commands', () => {
        for (const featureEnabled of [false, true]) {
            it(`builds the 7zip command with the updated tool feature ${featureEnabled ? 'enabled' : 'disabled'}`, () => {
                process.env.DISTRIBUTEDTASK_TASKS_USE7ZV2501INUTILITYCOMMONPACKAGE = String(featureEnabled);
                const runner = task.tool(process.execPath);
                const args: string[] = [];
                const arg = runner.arg.bind(runner);
                let command: string;
                let executionOptions: import('azure-pipelines-task-lib/toolrunner').IExecSyncOptions;
                runner.arg = value => {
                    args.push(...(Array.isArray(value) ? value : [value]));
                    return arg(value);
                };
                runner.execSync = options => {
                    executionOptions = options;
                    return { code: 0, stdout: '', stderr: '', error: undefined };
                };
                const archiveTask: typeof task = {
                    ...task,
                    osType: () => 'Windows_NT',
                    tool: toolPath => {
                        command = toolPath;
                        return runner;
                    }
                };
                mocker.deregisterMock('azure-pipelines-task-lib/task');
                mocker.registerMock('azure-pipelines-task-lib/task', archiveTask);
                const compress: typeof import('../compressutility') = require('../compressutility');
                const source = path.join(directory, 'source files');
                const archive = path.join(directory, 'output archive.zip');

                compress.createArchive(source, 'zip', archive);

                assert.strictEqual(command, path.join(
                    path.dirname(require.resolve('../compressutility')),
                    'tools', featureEnabled ? '7zip25' : '7zip24', '7zip', '7z.exe'
                ));
                assert.deepStrictEqual(args, ['a', '-tzip', archive, source + '/*']);
                assert.strictEqual(executionOptions.cwd, source);
            });
        }

        it('surfaces a nonzero tool-runner exit code', () => {
            const runner = task.tool(process.execPath);
            runner.execSync = () => ({ code: 1, stdout: '', stderr: 'test archive failure', error: undefined });
            const archiveTask: typeof task = { ...task, osType: () => 'Windows_NT', tool: () => runner };
            mocker.deregisterMock('azure-pipelines-task-lib/task');
            mocker.registerMock('azure-pipelines-task-lib/task', archiveTask);
            const compress: typeof import('../compressutility') = require('../compressutility');

            assert.throws(
                () => compress.createArchive(directory, 'zip', path.join(directory, 'output.zip')),
                /ArchiveCreationFailedWithError/
            );
        });
    });

    describe('Kubeconfig YAML', () => {
        it('updates the context using safeLoad/safeDump and preserves the remaining configuration', () => {
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            assert.deepStrictEqual(yaml.safeLoad(kubectl.getKubeconfigForCluster('TEST_CONTEXT')), {
                apiVersion: 'v1',
                kind: 'Config',
                'current-context': 'production',
                clusters: [{ name: 'cluster', cluster: { server: 'https://cluster.example.test' } }],
                contexts: [{ name: 'production', context: { cluster: 'cluster', user: 'user' } }],
                users: [{ name: 'user', user: { token: 'test-token' } }]
            });
        });

        it('returns the original YAML unchanged when no context override is supplied', () => {
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            assert.strictEqual(kubectl.getKubeconfigForCluster('TEST_NO_CONTEXT'), kubeconfig);
        });

        it('surfaces invalid YAML instead of returning a modified kubeconfig', () => {
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            assert.throws(() => kubectl.getKubeconfigForCluster('TEST_INVALID'), { name: 'YAMLException' });
        });

        it('builds a kubeconfig from endpoint parameters and decodes the API token', () => {
            process.env.ENDPOINT_URL_TEST = 'https://cluster.example.test';
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            assert.deepStrictEqual(JSON.parse(kubectl.createKubeconfig('TEST')), {
                apiVersion: 'v1',
                kind: 'Config',
                clusters: [{
                    cluster: {
                        'certificate-authority-data': 'test-ca-data',
                        server: 'https://cluster.example.test'
                    }
                }],
                users: [{ user: { token: 'test-api-token' } }]
            });
        });
    });

    describe('Telemetry semantic versions', () => {
        for (const version of ['2.99.0', '2.120.0-rc.1', '2.120.0', '3.0.0']) {
            it(`gates telemetry correctly for agent ${version}`, () => {
                process.env.AGENT_VERSION = version;
                process.env.SYSTEM_JOBID = 'test-job';
                const telemetry: typeof import('../telemetry') = require('../telemetry');

                telemetry.emitTelemetry('test-area', 'test-feature', { operation: 'test-operation' });

                if (version === '2.99.0' || version === '2.120.0-rc.1') {
                    assert.deepStrictEqual(messages, []);
                } else {
                    const prefix = '##vso[telemetry.publish area=test-area;feature=test-feature]';
                    assert.strictEqual(messages.length, 1);
                    assert.ok(messages[0].startsWith(prefix));
                    const event = JSON.parse(messages[0].slice(prefix.length));
                    assert.strictEqual(event.AGENT_VERSION, version);
                    assert.strictEqual(event.SYSTEM_JOBID, 'test-job');
                    assert.strictEqual(event.operation, 'test-operation');
                }
            });
        }

        it('logs an invalid agent version without publishing telemetry', () => {
            process.env.AGENT_VERSION = 'invalid-version';
            const telemetry: typeof import('../telemetry') = require('../telemetry');

            telemetry.emitTelemetry('test-area', 'test-feature', {});

            assert.deepStrictEqual(messages, []);
            assert.match(taskOutput, /Unable to log telemetry/);
        });
    });

    describe('Tool downloads and caching', () => {
        let downloads: { url: string; fileName: string; destination: string }[];
        let archives: string[];
        let extractedDirectory: string;
        const extension = os.type() === 'Windows_NT' ? '.exe' : '';
        const platform = { Windows_NT: 'windows', Linux: 'linux', Darwin: 'darwin' }[os.type()];
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        beforeEach(() => {
            const toolLib: typeof import('azure-pipelines-tool-lib/tool') = require('azure-pipelines-tool-lib/tool');
            downloads = [];
            archives = [];
            extractedDirectory = path.join(directory, 'extracted');
            fs.mkdirSync(path.join(extractedDirectory, 'platform'), { recursive: true });
            fs.writeFileSync(path.join(extractedDirectory, 'platform', `helm${extension}`), 'helm fixture');
            const tools: typeof toolLib = {
                ...toolLib,
                async downloadTool(url, fileName) {
                    const destination = path.join(directory, fileName || 'downloaded-kubectl');
                    downloads.push({ url, fileName, destination });
                    fs.writeFileSync(destination, 'download fixture');
                    return destination;
                },
                async extractZip(archive) {
                    archives.push(archive);
                    return extractedDirectory;
                }
            };
            mocker.registerMock('azure-pipelines-tool-lib/tool', tools);
        });

        it('downloads Helm with a UUID filename, extracts it, and reuses the real tool cache', async () => {
            const helm: typeof import('../helmutility') = require('../helmutility');

            const executable = await helm.downloadHelm('v3.16.0');
            const cachedExecutable = await helm.downloadHelm('v3.16.0');

            assert.strictEqual(cachedExecutable, executable);
            assert.strictEqual(fs.readFileSync(executable, 'utf8'), 'helm fixture');
            assert.ok(executable.startsWith(process.env.AGENT_TOOLSDIRECTORY + path.sep));
            assert.strictEqual(downloads.length, 1);
            assert.strictEqual(downloads[0].url, `https://storage.googleapis.com/kubernetes-helm/helm-v3.16.0-${platform}-amd64.zip`);
            assert.ok(downloads[0].fileName.startsWith('helm-v3.16.0-'));
            assert.ok(downloads[0].fileName.endsWith('.zip'));
            assert.match(downloads[0].fileName.slice('helm-v3.16.0-'.length, -'.zip'.length), uuidPattern);
            assert.deepStrictEqual(archives, [downloads[0].destination]);
        });

        it('downloads kubectl and reuses the real cached executable', async () => {
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            const executable = await kubectl.downloadKubectl('v1.32.0');
            const cachedExecutable = await kubectl.downloadKubectl('v1.32.0');

            assert.strictEqual(cachedExecutable, executable);
            assert.strictEqual(path.basename(executable), `kubectl${extension}`);
            assert.strictEqual(fs.readFileSync(executable, 'utf8'), 'download fixture');
            assert.ok(executable.startsWith(process.env.AGENT_TOOLSDIRECTORY + path.sep));
            assert.strictEqual(downloads.length, 1);
            assert.strictEqual(downloads[0].url, `https://dl.k8s.io/release/v1.32.0/bin/${platform}/amd64/kubectl${extension}`);
        });

        it('uses distinct UUID temporary filenames and trims the downloaded kubectl version', async () => {
            const requests: { url: string; destination: string; printData: boolean; handleRedirect: boolean }[] = [];
            const download: typeof import('../downloadutility') = {
                async download(url, destination, printData, handleRedirect) {
                    requests.push({ url, destination, printData, handleRedirect });
                    fs.writeFileSync(destination, 'v1.34.0\r\n');
                }
            };
            mocker.registerMock('./downloadutility', download);
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            assert.strictEqual(await kubectl.getStableKubectlVersion(), 'v1.34.0');
            assert.strictEqual(await kubectl.getStableKubectlVersion(), 'v1.34.0');

            assert.strictEqual(requests.length, 2);
            assert.notStrictEqual(requests[0].destination, requests[1].destination);
            for (const request of requests) {
                assert.strictEqual(request.url, 'https://dl.k8s.io/release/stable.txt');
                assert.strictEqual(path.dirname(request.destination), directory);
                assert.match(path.basename(request.destination, '.txt'), uuidPattern);
                assert.strictEqual(request.printData, false);
                assert.strictEqual(request.handleRedirect, true);
            }
        });

        it('warns and uses the fallback kubectl version when downloading fails', async () => {
            const download: typeof import('../downloadutility') = {
                async download() {
                    throw new Error('test download failed');
                }
            };
            mocker.registerMock('./downloadutility', download);
            const kubectl: typeof import('../kubectlutility') = require('../kubectlutility');

            assert.strictEqual(await kubectl.getStableKubectlVersion(), kubectl.stableKubectlVersion);
            assert.match(taskOutput, /test download failed/);
            assert.match(taskOutput, /##vso\[task\.issue type=warning;/);
        });
    });

    describe('REST client requests', () => {
        let server: http.Server;
        let sockets: Set<Socket>;
        let uri: string;
        let rest: typeof import('../restutilities');
        let options: import('../restutilities').WebRequestOptions;

        beforeEach(async () => {
            rest = require('../restutilities');
            options = new rest.WebRequestOptions();
            options.retryCount = 2;
            options.retryIntervalInSeconds = 0.001;
            options.httpGlobalAgentOptions = { keepAlive: false };
            sockets = new Set();
            server = http.createServer();
            server.on('connection', socket => {
                sockets.add(socket);
                socket.on('close', () => sockets.delete(socket));
            });
            server.listen(0, '127.0.0.1');
            await once(server, 'listening');
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            uri = `http://127.0.0.1:${address.port}/items`;
        });

        afterEach(async () => {
            for (const socket of sockets) {
                socket.destroy();
            }
            await new Promise<void>((resolve, reject) => {
                server.close(error => error ? reject(error) : resolve());
            });
        });

        it('forwards the method, body, and headers and parses the JSON response', async () => {
            process.env.AZURE_HTTP_USER_AGENT = 'utility-common-test';
            let receivedBody = '';
            let receivedMethod: string;
            let receivedHeaders: http.IncomingHttpHeaders;
            server.on('request', (request, response) => {
                receivedMethod = request.method;
                receivedHeaders = request.headers;
                request.setEncoding('utf8');
                request.on('data', chunk => receivedBody += chunk);
                request.on('end', () => {
                    response.writeHead(201, { 'Content-Type': 'application/json', 'X-Test': 'response-header' });
                    response.end('{"created":true}');
                });
            });
            const response = await rest.sendRequest({
                method: 'POST',
                uri,
                headers: { 'Content-Type': 'application/json', 'X-Test': 'request-header' },
                body: '{"name":"example"}'
            }, options);

            assert.strictEqual(receivedMethod, 'POST');
            assert.strictEqual(receivedBody, '{"name":"example"}');
            assert.strictEqual(receivedHeaders['x-test'], 'request-header');
            assert.strictEqual(receivedHeaders['content-type'], 'application/json');
            assert.strictEqual(receivedHeaders['user-agent'], 'utility-common-test');
            assert.strictEqual(response.statusCode, 201);
            assert.strictEqual(response.headers['x-test'], 'response-header');
            assert.deepStrictEqual(response.body, { created: true });
        });

        it('passes proxy, TLS, agent, and timeout settings into the real HTTP client', async () => {
            process.env.AGENT_PROXYURL = 'http://127.0.0.1:1';
            process.env.AGENT_PROXYUSERNAME = 'test-user';
            process.env.AGENT_PROXYPASSWORD = 'test-password';
            process.env.AGENT_PROXYBYPASSLIST = JSON.stringify(['127.0.0.1']);
            process.env.VSTS_ARM_REST_IGNORE_SSL_ERRORS = 'TrUe';
            options.httpGlobalAgentOptions = { keepAlive: false, timeout: 4321 };
            options.socketTimeout = 1234;
            const httpClient: typeof import('typed-rest-client/HttpClient') = require('typed-rest-client/HttpClient');
            let clientOptions: import('typed-rest-client/Interfaces').IRequestOptions;
            const client: typeof httpClient = {
                ...httpClient,
                HttpClient: class extends httpClient.HttpClient {
                    constructor(...args: ConstructorParameters<typeof httpClient.HttpClient>) {
                        super(...args);
                        clientOptions = args[2];
                    }
                }
            };
            mocker.registerMock('typed-rest-client/HttpClient', client);
            mocker.resetCache();
            rest = require('../restutilities');
            server.on('request', (request, response) => response.end('{}'));

            await rest.sendRequest({ method: 'GET', uri, headers: {}, body: '' }, options);

            assert.deepStrictEqual(clientOptions.proxy, {
                proxyUrl: 'http://127.0.0.1:1',
                proxyUsername: 'test-user',
                proxyPassword: 'test-password',
                proxyBypassHosts: ['127.0.0.1']
            });
            assert.strictEqual(clientOptions.ignoreSslError, true);
            assert.deepStrictEqual(clientOptions.globalAgentOptions, options.httpGlobalAgentOptions);
            assert.strictEqual(clientOptions.socketTimeout, 1234);
        });

        it('returns a non-retriable HTTP error with its plain-text body', async () => {
            let requests = 0;
            server.on('request', (request, response) => {
                requests++;
                response.writeHead(404, { 'Content-Type': 'text/plain' });
                response.end('not found');
            });

            const response = await rest.sendRequest({ method: 'GET', uri, headers: {}, body: '' }, options);

            assert.strictEqual(requests, 1);
            assert.strictEqual(response.statusCode, 404);
            assert.strictEqual(response.body, 'not found');
        });

        for (const recover of [true, false]) {
            it(`${recover ? 'recovers from' : 'stops retrying'} a retriable HTTP status`, async () => {
                let requests = 0;
                server.on('request', (request, response) => {
                    requests++;
                    response.writeHead(recover && requests === 2 ? 200 : 503);
                    response.end('{"attempt":' + requests + '}');
                });

                const response = await rest.sendRequest({ method: 'GET', uri, headers: {}, body: '' }, options);

                assert.strictEqual(requests, 2);
                assert.strictEqual(response.statusCode, recover ? 200 : 503);
                assert.deepStrictEqual(response.body, { attempt: 2 });
            });
        }

        it('retries a connection reset and returns the subsequent response', async () => {
            let requests = 0;
            server.on('request', (request, response) => {
                requests++;
                if (requests === 1) {
                    request.socket.destroy();
                } else {
                    response.end('{"recovered":true}');
                }
            });

            const response = await rest.sendRequest({ method: 'GET', uri, headers: {}, body: '' }, options);

            assert.strictEqual(requests, 2);
            assert.deepStrictEqual(response.body, { recovered: true });
        });
    });

    describe('Publish profile XML', () => {
        let publishProfile: typeof import('../publishProfileUtility');

        beforeEach(() => {
            publishProfile = require('../publishProfileUtility');
        });

        it('parses publish-profile attributes, including XML entities', async () => {
            const xml = '<publishData><publishProfile publishUrl="example.scm.azurewebsites.net:443" userName="$example" userPWD="test&amp;&quot;password" destinationAppUrl="https://example.azurewebsites.net" /></publishData>';

            assert.deepStrictEqual(await publishProfile.getSCMCredentialsFromPublishProfile(xml), {
                scmUri: 'https://example.scm.azurewebsites.net',
                username: '$example',
                password: 'test&"password',
                applicationUrl: 'https://example.azurewebsites.net'
            });
        });

        it('rejects malformed XML', async () => {
            await assert.rejects(
                publishProfile.getSCMCredentialsFromPublishProfile('<publishData><publishProfile></publishData>'),
                /Failed publish profile XML parsing/
            );
        });

        it('rejects XML without publish-profile attributes', async () => {
            await assert.rejects(
                publishProfile.getSCMCredentialsFromPublishProfile('<publishData />'),
                /Invalid publish profile/
            );
        });

        it('rejects a publish profile without an SCM URL', async () => {
            const xml = '<publishData><publishProfile publishUrl="example.azurewebsites.net:443" userName="$example" userPWD="test-password" destinationAppUrl="https://example.azurewebsites.net" /></publishData>';

            await assert.rejects(publishProfile.getSCMCredentialsFromPublishProfile(xml), /does not contain kudu URL/);
        });
    });
}
