import assert = require("assert");
import fs = require("fs");
import http = require("http");
import https = require("https");
import os = require("os");
import tls = require("tls");
import * as ttm from 'azure-pipelines-task-lib/mock-test';
import * as path from 'path';
import { execFileSync } from 'child_process';
import tl = require('azure-pipelines-task-lib/task');
import { ApplicationTokenCredentials } from '../azure-arm-common';
import webClient = require('../webClient');

export function ScopeTokenTests(defaultTimeout = 2000) {
    function createCredentials(): any {
        return new ApplicationTokenCredentials(
            'service-connection',
            'client-id',
            'tenant-id',
            'client-secret',
            'https://management.azure.com/',
            'https://login.microsoftonline.com/',
            'https://management.azure.com/',
            false,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            true
        );
    }

    describe('token acquisition serialization', () => {
        it('serializes token requests, including forced refreshes', async () => {
            const credentials = createCredentials();
            let activeRequests = 0;
            let maxActiveRequests = 0;
            const forces: (boolean | undefined)[] = [];
            let requestCount = 0;
            credentials.getMSALToken = async (force?: boolean) => {
                forces.push(force);
                activeRequests++;
                maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
                await new Promise(resolve => setTimeout(resolve, 10));
                activeRequests--;
                return `token-${++requestCount}`;
            };

            const tokens = await Promise.all([
                credentials.getToken(),
                credentials.getToken(),
                credentials.getToken(true)
            ]);

            assert.deepStrictEqual(tokens, ['token-1', 'token-2', 'token-3']);
            assert.deepStrictEqual(forces, [undefined, undefined, true]);
            assert.strictEqual(maxActiveRequests, 1);
        });

        it('continues processing queued requests after a token request fails', async () => {
            const credentials = createCredentials();
            let requestCount = 0;
            credentials.getMSALToken = async () => {
                if (++requestCount === 1) {
                    throw new Error('token request failed');
                }
                return 'next-token';
            };

            await assert.rejects(credentials.getToken(), /token request failed/);
            assert.strictEqual(await credentials.getToken(), 'next-token');
        });
    });

    describe('MSAL proxy network client', () => {
        it('uses the configured proxy when NO_PROXY matches and does not follow redirects', async function () {
            this.timeout(defaultTimeout);

            const previousUsername = process.env["AGENT_PROXYUSERNAME"];
            const previousPassword = process.env["AGENT_PROXYPASSWORD"];
            const previousNoProxy = process.env["NO_PROXY"];
            const requests: { method: string; path: string; authorization: string; body: string }[] = [];
            const proxyServer = http.createServer((_request, response) => {
                response.writeHead(500).end(JSON.stringify({ error: 'Unexpected direct request' }));
            });
            proxyServer.on('connect', (request, socket) => {
                socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                let requestBuffer = Buffer.alloc(0);
                socket.on('data', chunk => {
                    requestBuffer = Buffer.concat([requestBuffer, chunk]);
                    const headersEnd = requestBuffer.indexOf('\r\n\r\n');
                    if (headersEnd < 0) {
                        return;
                    }

                    const requestHeaders = requestBuffer.subarray(0, headersEnd).toString();
                    const bodyStart = headersEnd + 4;
                    const contentLength = Number(/content-length:\s*(\d+)/i.exec(requestHeaders)?.[1] || 0);
                    if (requestBuffer.length < bodyStart + contentLength) {
                        return;
                    }

                    const [requestLine] = requestHeaders.split('\r\n');
                    const isRedirect = requestLine.includes('/redirect');
                    requests.push({
                        method: requestLine.split(' ')[0],
                        path: requestLine.split(' ')[1],
                        authorization: request.headers['proxy-authorization'],
                        body: requestBuffer.subarray(bodyStart, bodyStart + contentLength).toString()
                    });

                    const responseBody = JSON.stringify({ access_token: 'proxy-token' });
                    socket.end(
                        (isRedirect ? 'HTTP/1.1 302 Found\r\nLocation: http://redirect-target.invalid/token\r\n' : 'HTTP/1.1 200 OK\r\n') +
                        'Content-Type: application/json\r\n' +
                        'X-Proxy-Response: verified\r\n' +
                        `Content-Length: ${Buffer.byteLength(responseBody)}\r\n` +
                        'Connection: close\r\n\r\n' +
                        responseBody
                    );
                });
            });

            try {
                process.env["NO_PROXY"] = "127.0.0.1";
                await new Promise<void>(resolve => proxyServer.listen(0, '127.0.0.1', resolve));
                const address = proxyServer.address() as import('net').AddressInfo;
                const proxyUrl = `http://127.0.0.1:${address.port}`;
                const proxyCredentials = [
                    { username: 'proxy-user', password: 'proxy-password', authorization: 'Basic cHJveHktdXNlcjpwcm94eS1wYXNzd29yZA==' },
                    { username: 'proxy-user', password: '', authorization: 'Basic cHJveHktdXNlcjo=' },
                    { username: '', password: 'proxy-password', authorization: undefined }
                ];

                for (const [index, proxyCredential] of proxyCredentials.entries()) {
                    if (proxyCredential.username) {
                        process.env["AGENT_PROXYUSERNAME"] = proxyCredential.username;
                    } else {
                        delete process.env["AGENT_PROXYUSERNAME"];
                    }
                    if (proxyCredential.password) {
                        process.env["AGENT_PROXYPASSWORD"] = proxyCredential.password;
                    } else {
                        delete process.env["AGENT_PROXYPASSWORD"];
                    }

                    const networkClient = createCredentials().getProxyClient(new URL(proxyUrl));
                    const getResponse = await networkClient.sendGetRequestAsync(`${proxyUrl}/get/${index}`, {
                        headers: { 'x-request': 'get' }
                    });

                    assert.strictEqual(getResponse.status, 200);
                    assert.deepStrictEqual(getResponse.body, { access_token: 'proxy-token' });
                    assert.strictEqual(getResponse.headers['x-proxy-response'], 'verified');
                    assert.strictEqual(requests[index].authorization, proxyCredential.authorization);
                }

                const networkClient = createCredentials().getProxyClient(new URL(proxyUrl));
                const redirectResponse = await networkClient.sendPostRequestAsync(`${proxyUrl}/redirect`, {
                    headers: { 'x-request': 'redirect' },
                    body: 'sensitive-request-body'
                });
                assert.strictEqual(redirectResponse.status, 302);
                assert.strictEqual(requests.length, 4, 'the redirected request must not be sent');
                assert.strictEqual(requests[3].body, 'sensitive-request-body');
            } finally {
                await new Promise<void>(resolve => proxyServer.close(() => resolve()));
                if (previousUsername === undefined) {
                    delete process.env["AGENT_PROXYUSERNAME"];
                } else {
                    process.env["AGENT_PROXYUSERNAME"] = previousUsername;
                }
                if (previousPassword === undefined) {
                    delete process.env["AGENT_PROXYPASSWORD"];
                } else {
                    process.env["AGENT_PROXYPASSWORD"] = previousPassword;
                }
                if (previousNoProxy === undefined) {
                    delete process.env["NO_PROXY"];
                } else {
                    process.env["NO_PROXY"] = previousNoProxy;
                }
            }
        });

        it('sends an authenticated HTTPS POST through the configured proxy', async function () {
            this.timeout(defaultTimeout * 3);

            const previousUsername = process.env["AGENT_PROXYUSERNAME"];
            const previousPassword = process.env["AGENT_PROXYPASSWORD"];
            const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'arm-rest-proxy-'));
            const proxyServer = http.createServer();
            const connect = tls.connect;
            let tunnelSocket: import('stream').Duplex;

            try {
                const openssl = process.platform === 'win32'
                    ? path.join(__dirname, '..', 'openssl3.5.10', 'openssl.exe')
                    : 'openssl';
                const keyPath = path.join(directory, 'key.pem');
                const certPath = path.join(directory, 'cert.pem');
                const configPath = path.join(directory, 'openssl.cnf');
                fs.writeFileSync(configPath, '[req]\ndistinguished_name = dn\n[dn]\n');
                execFileSync(openssl, [
                    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
                    '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1',
                    '-subj', '/CN=localhost', '-config', configPath
                ], { timeout: defaultTimeout * 2, windowsHide: true, stdio: 'pipe' });

                const cert = fs.readFileSync(certPath);
                let targetRequest: { method: string; url: string; body: string };
                const target = https.createServer({ key: fs.readFileSync(keyPath), cert }, (request, response) => {
                    let body = '';
                    request.setEncoding('utf8');
                    request.on('data', chunk => { body += chunk; });
                    request.on('end', () => {
                        targetRequest = { method: request.method, url: request.url, body };
                        response.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
                        response.end(JSON.stringify({ access_token: 'proxy-token' }));
                    });
                });

                let authorization: string;
                proxyServer.on('connect', (request, socket, head) => {
                    tunnelSocket = socket;
                    authorization = request.headers['proxy-authorization'];
                    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                    if (head.length > 0) {
                        socket.unshift(head);
                    }
                    target.emit('connection', socket);
                });
                await new Promise<void>((resolve, reject) => {
                    proxyServer.once('error', reject);
                    proxyServer.listen(0, '127.0.0.1', resolve);
                });
                const { port } = proxyServer.address() as import('net').AddressInfo;

                // Trust the ephemeral certificate only for TLS inside this test's CONNECT tunnel.
                Object.assign(tls, {
                    connect(...args: unknown[]) {
                        const index = typeof args[0] === 'number' ? 1 : 0;
                        const options = args[index] as tls.ConnectionOptions;
                        if (options?.socket?.remotePort === port) {
                            args[index] = { ...options, ca: cert };
                        }
                        return Reflect.apply(connect, tls, args);
                    }
                });
                process.env["AGENT_PROXYUSERNAME"] = "proxy-user";
                process.env["AGENT_PROXYPASSWORD"] = "proxy-password";
                const networkClient = createCredentials().getProxyClient(new URL(`http://127.0.0.1:${port}`));
                const response = await networkClient.sendPostRequestAsync(`https://localhost:${port}/token`, { body: 'request-body' });

                assert.strictEqual(response.status, 200);
                assert.deepStrictEqual(response.body, { access_token: 'proxy-token' });
                assert.strictEqual(authorization, `Basic ${Buffer.from('proxy-user:proxy-password').toString('base64')}`);
                assert.deepStrictEqual(targetRequest, { method: 'POST', url: '/token', body: 'request-body' });
            } finally {
                tunnelSocket?.destroy();
                Object.assign(tls, { connect });
                if (previousUsername === undefined) {
                    delete process.env["AGENT_PROXYUSERNAME"];
                } else {
                    process.env["AGENT_PROXYUSERNAME"] = previousUsername;
                }
                if (previousPassword === undefined) {
                    delete process.env["AGENT_PROXYPASSWORD"];
                } else {
                    process.env["AGENT_PROXYPASSWORD"] = previousPassword;
                }
                await new Promise<void>(resolve => proxyServer.close(() => resolve()));
                fs.rmSync(directory, { recursive: true, force: true });
            }
        });
    });

    describe('legacy managed identity authorization', () => {
        const originalSendRequest = webClient.sendRequest;
        const resource = 'https://management.azure.com/';

        afterEach(() => Object.assign(webClient, { sendRequest: originalSendRequest }));

        it('retries a throttled request and resolves the native promise with the token', async function () {
            this.timeout(defaultTimeout);
            let requestCount = 0;
            const sendRequest: typeof webClient.sendRequest = async () => {
                if (++requestCount === 1) {
                    return { statusCode: 429, statusMessage: 'Too Many Requests', headers: {}, body: {} };
                }
                return { statusCode: 200, statusMessage: 'OK', headers: {}, body: { access_token: 'fixture-token' } };
            };
            Object.assign(webClient, { sendRequest });

            const token = ApplicationTokenCredentials.getMSIAuthorizationToken(4, 0, resource);

            assert(token instanceof Promise);
            assert.strictEqual(await token, 'fixture-token');
            assert.strictEqual(requestCount, 2);
        });

        it('rejects with the MSI status error once retries are exhausted', async () => {
            const sendRequest: typeof webClient.sendRequest = async () => ({
                statusCode: 500, statusMessage: 'Internal Server Error', headers: {}, body: {}
            });
            Object.assign(webClient, { sendRequest });

            await assert.rejects(
                ApplicationTokenCredentials.getMSIAuthorizationToken(5, 0, resource),
                error => error === tl.loc('CouldNotFetchAccessTokenforMSIStatusCode', 500, 'Internal Server Error')
            );
        });
    });

    for (const runtime of [16, 20, 22, 24]) {
        for (const feature of ["undefined", "false", "true"]) {
            it(`selects a compatible scoped-token client for simulated Node ${runtime}, feature ${feature}`, function () {
                this.timeout(defaultTimeout);
                const output = execFileSync(process.execPath, [
                    path.join(__dirname, "scope-token-runtime-tests.js"), String(runtime), feature
                ], { encoding: "utf8", timeout: defaultTimeout });
                assert(output.includes("RUNTIME_SCOPE_TEST_PASSED"));
            });

        }
    }

    for (const runtime of [16, 20]) {
        for (const feature of ["undefined", "false", "true"]) {
            it(`refreshes scoped WIF assertions on Node ${runtime}, feature ${feature}`, function () {
                this.timeout(defaultTimeout);
                const output = execFileSync(process.execPath, [
                    path.join(__dirname, "scope-token-runtime-tests.js"), String(runtime), feature, "refresh", "WorkloadIdentityFederation"
                ], { encoding: "utf8", timeout: defaultTimeout });
                assert(output.includes("RUNTIME_SCOPE_TEST_PASSED"));
            });

            it(`preserves scoped managed identity selection on Node ${runtime}, feature ${feature}`, function () {
                this.timeout(defaultTimeout);
                const output = execFileSync(process.execPath, [
                    path.join(__dirname, "scope-token-runtime-tests.js"), String(runtime), feature,
                    "msi", "ManagedServiceIdentity", "MOCK_USER_ASSIGNED_CLIENT"
                ], { encoding: "utf8", timeout: defaultTimeout });
                assert(output.includes("RUNTIME_SCOPE_TEST_PASSED"));
            });
        }

        it(`does not fall back to ARM after scoped MSAL failure on Node ${runtime}`, function () {
            this.timeout(defaultTimeout);
            const output = execFileSync(process.execPath, [
                path.join(__dirname, "scope-token-runtime-tests.js"), String(runtime), "true", "failure"
            ], { encoding: "utf8", timeout: defaultTimeout });
            assert(output.includes("RUNTIME_SCOPE_TEST_PASSED"));
        });

        it(`reports scoped WIF assertion failures without MSAL retries on Node ${runtime}`, function () {
            this.timeout(defaultTimeout);
            const output = execFileSync(process.execPath, [
                path.join(__dirname, "scope-token-runtime-tests.js"), String(runtime), "true", "oidc-failure", "WorkloadIdentityFederation"
            ], { encoding: "utf8", timeout: defaultTimeout });
            assert(output.includes("RUNTIME_SCOPE_TEST_PASSED"));
        });
    }

    it('acquireTokenForScope honors scoped-token behavior and feature gating', function (done: Mocha.Done) {
        this.timeout(defaultTimeout);
        let tp = path.join(__dirname, 'scope-token-tests.js');
        let tr: ttm.MockTestRunner = new ttm.MockTestRunner(tp);
        tr.nodePath = process.execPath;

        tr.runAsync()
            .then(() => {
                assert(tr.succeeded, "scope-token-tests should have passed but failed.");

                console.log("\tvalidating scoped token success");
                scopedTokenSuccess(tr);
                console.log("\tvalidating authenticated proxy options");
                authenticatedProxyOptions(tr);
                console.log("\tvalidating proxy options reach credential constructors");
                credentialConstructorsReceiveProxyOptions(tr);
                console.log("\tvalidating proxy default ports");
                proxyDefaultPorts(tr);
                console.log("\tvalidating bypassed proxy options");
                bypassedProxyOptions(tr);
                console.log("\tvalidating no-proxy options");
                noProxyOptions(tr);
                console.log("\tvalidating flag-off proxy behavior");
                featureDisabledDoesNotReadProxy(tr);
                console.log("\tvalidating scoped token success on Node <22 (MSAL path)");
                scopedTokenSuccessOnLegacyNode(tr);
                console.log("\tvalidating Managed Identity scope resource selection");
                managedIdentityScopeResource(tr);
                assert(tr.stdOutContained("MSI_SCOPED_CLIENT_ID: preserved"),
                    "Scoped managed identity must retain the configured user-assigned client ID");
                console.log("\tvalidating Managed Identity legacy resource when feature is disabled");
                managedIdentityLegacyResourceWhenFeatureDisabled(tr);
                console.log("\tvalidating federated token file cleanup");
                federatedTokenFileCleanup(tr);
                console.log("\tvalidating unknown Kudu auth mode");
                unknownKuduAuthMode(tr);
                console.log("\tvalidating Kudu auth telemetry is disabled with the feature");
                kuduAuthModeFeatureDisabled(tr);
                console.log("\tvalidating fallback when the feature is disabled");
                fallbackWhenFeatureDisabled(tr);
                console.log("\tvalidating fallback (with warning) when the scope is unmapped");
                fallbackWhenScopeUnmapped(tr);
                console.log("\tvalidating scoped token acquisition failure");
                scopedTokenFailure(tr);

                done();
            })
            .catch((error) => {
                console.log(tr.stdout);
                console.log(tr.stderr);
                done(error);
            });
    });
}

function authenticatedProxyOptions(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('AUTHENTICATED_PROXY_OPTIONS: applied'),
        'Should pass the authenticated agent proxy to Azure Identity');
}

function credentialConstructorsReceiveProxyOptions(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('PROXY_CONSTRUCTOR_OPTIONS: applied'),
        'Should pass proxy options to WIF and SPN Azure Identity constructors');
}

function proxyDefaultPorts(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('PROXY_DEFAULT_PORTS: http=80 https=443'),
        'Should select protocol-appropriate ports when the proxy URL omits one');
}

function bypassedProxyOptions(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('BYPASSED_PROXY_OPTIONS: omitted'),
        'Should omit Azure Identity proxy options when the authority is bypassed');
}

function noProxyOptions(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('NO_PROXY_OPTIONS: omitted'),
        'Should omit Azure Identity proxy options when no agent proxy is configured');
}

function featureDisabledDoesNotReadProxy(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('FEATURE_DISABLED_PROXY_READ: false'),
        'Flag-off behavior should not read Azure Identity proxy configuration');
}

function scopedTokenSuccess(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('SCOPED_TOKEN: DUMMY_APPSERVICE_TOKEN'),
        'Should have returned the App Service-audience token when the scope is mapped');
    assert(tr.stdOutContained('"requestedAudience":"AppService"'),
        'Scoped telemetry should record the App Service audience');
    assert(tr.stdOutContained('"outcome":"scoped"'),
        'Should have emitted telemetry with outcome scoped');
}

function scopedTokenSuccessOnLegacyNode(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('SCOPED_TOKEN_LEGACY_NODE: DUMMY_APPSERVICE_TOKEN_VIA_MSAL'),
        'Should have returned the App Service-audience token via MSAL when @azure/identity is unavailable (Node <16)');
    assert(tr.stdOutContained('using MSAL to acquire scoped token instead of @azure/identity'),
        'Should have logged that MSAL is used instead of @azure/identity');
}

function managedIdentityScopeResource(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('MSI_SCOPE_RESOURCE: https://appservice'),
        'Managed Identity should request the App Service resource for an App Service scope');
}

function managedIdentityLegacyResourceWhenFeatureDisabled(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('MSI_FEATURE_DISABLED_RESOURCE: https://management.azure.com/'),
        'Managed Identity should preserve the ARM resource when the feature is disabled');
}

function federatedTokenFileCleanup(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('FEDERATED_TOKEN_CLEANUP_TEST: completed'),
        'Federated token file cleanup test should have completed');
    assert(tr.stdOutContained('feature=FederatedTokenFileCleanup]{"outcome":"deleted"}'),
        'Successful federated token file cleanup should emit telemetry');
    assert(tr.stdOutContained('feature=FederatedTokenFileCleanup]{"outcome":"error"}'),
        'Failed federated token file cleanup should emit telemetry');
}

function unknownKuduAuthMode(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('KUDU_AUTH_UNKNOWN: emitted'),
        'Unknown Kudu auth mode test should have completed');
    assert(tr.stdOutContained('"authMode":"unknown"'),
        'Missing scope metadata should be classified as unknown');
}

function kuduAuthModeFeatureDisabled(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('KUDU_AUTH_DISABLED_TELEMETRY: false'),
        'Should not emit KuduAuthMode telemetry when the feature is disabled');
}

// Feature disabled: returns the ARM-audience token and emits no new scope-token telemetry.
function fallbackWhenFeatureDisabled(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('FALLBACK_DISABLED_TOKEN: DUMMY_ACCESS_TOKEN'),
        'Should have returned the ARM-audience token when the feature is disabled');
    assert(tr.stdOutContained('FALLBACK_DISABLED_TELEMETRY: false'),
        'Should not emit KuduScopeLevelToken telemetry when the feature is disabled');
}

// Feature enabled but no scope mapped: warns, then returns the ARM-audience token, outcome "fallbackUnmapped".
function fallbackWhenScopeUnmapped(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('FALLBACK_UNMAPPED_TOKEN: DUMMY_ACCESS_TOKEN'),
        'Should have returned the ARM-audience token when the scope is unmapped');
    assert(tr.stdOutContained('falling back to an ARM-audience token'),
        'Should have warned when the feature is enabled but the scope is unmapped');
    assert(tr.stdOutContained('"outcome":"fallbackUnmapped"'),
        'Should have emitted telemetry with outcome fallbackUnmapped');
    assert(tr.stdOutContained('"requestedAudience":"ARM"'),
        'Fallback telemetry should record the ARM audience');
}

function scopedTokenFailure(tr: ttm.MockTestRunner) {
    assert(tr.stdOutContained('SCOPED_TOKEN_ERROR:'),
        'Should have surfaced the scoped token acquisition failure');
    assert(tr.stdOutContained('Status code: AuthenticationRequiredError, status message: network_error'),
        'Should preserve Azure Identity error details instead of reporting undefined values');
    assert(!tr.stdOutContained('Status code: undefined, status message: undefined'),
        'Should not discard Azure Identity error details');
    assert(tr.stdOutContained('"requestedAudience":"None"'),
        'Failure telemetry should not report an ARM audience');
    assert(tr.stdOutContained('"outcome":"error"'),
        'Should have emitted telemetry with outcome error');
}
