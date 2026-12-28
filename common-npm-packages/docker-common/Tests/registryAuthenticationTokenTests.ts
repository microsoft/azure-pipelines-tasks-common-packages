import assert = require("assert");
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// azure-arm-rest reads the agent temp directory during module initialization.
process.env["AGENT_TEMPDIRECTORY"] = process.env["AGENT_TEMPDIRECTORY"] || os.tmpdir();

import * as tl from "azure-pipelines-task-lib/task";
import ContainerConnection from "../containerconnection";
import RegistryServerAuthenticationToken from "../registryauthenticationprovider/registryauthenticationtoken";

export function runRegistryAuthenticationTokenTests() {
    const email = 'user@example.com';

    function createToken(registry: string, username: string, password: string): RegistryServerAuthenticationToken {
        return new RegistryServerAuthenticationToken(username, password, registry, email, 'VSTS');
    }

    function encode(username: string, password: string): string {
        return Buffer.from(`${username}:${password}`).toString('base64');
    }

    function captureStdout<T>(action: () => T): { result: T, lines: string[] } {
        const chunks: string[] = [];
        const originalWrite = process.stdout.write;
        (process.stdout as any).write = (chunk: any) => {
            chunks.push(String(chunk));
            return true;
        };
        try {
            const result = action();
            return { result, lines: chunks.join('').split(/\r?\n/).filter(line => line.length > 0) };
        } finally {
            (process.stdout as any).write = originalWrite;
        }
    }

    function assertMaskedWithoutVariable(lines: string[], encodedCredentials: string): void {
        const secretLine = `##vso[task.setsecret]${encodedCredentials}`;
        assert.ok(lines.indexOf(secretLine) >= 0,
            'the encoded credentials should be registered as a secret for log masking');
        assert.strictEqual(lines.findIndex(line => line.indexOf(encodedCredentials) >= 0), lines.indexOf(secretLine),
            'the encoded credentials must be registered as a secret before they appear in any other output');
        assert.ok(!lines.some(line => line.startsWith('##vso[task.setvariable') && line.indexOf(encodedCredentials) >= 0),
            'the encoded credentials must not be published as a pipeline variable');
        assert.ok(!lines.some(line => line.indexOf('CONTAINER_AUTHENTICATIONTOKEN') >= 0),
            'the CONTAINER_AUTHENTICATIONTOKEN variable must not be set');
    }

    describe('RegistryServerAuthenticationToken', () => {
        const registry = 'testregistry.example.io';
        const encodedCredentials = encode('fixture-user', 'fixture-password');

        it('getDockerConfig() masks the encoded credentials without setting a pipeline variable', () => {
            const { lines } = captureStdout(() => createToken(registry, 'fixture-user', 'fixture-password').getDockerConfig());
            assertMaskedWithoutVariable(lines, encodedCredentials);
        });

        it('getDockerConfig() returns the same Docker config as before', () => {
            const { result } = captureStdout(() => createToken(registry, 'fixture-user', 'fixture-password').getDockerConfig());
            assert.strictEqual(result,
                `{"auths": { "${registry}": {"auth": "${encodedCredentials}", "email": "${email}" } }, "HttpHeaders":{"X-Meta-Source-Client":"VSTS"} }`);
        });

        it('getDockerAuth() masks the encoded credentials without setting a pipeline variable', () => {
            const { lines } = captureStdout(() => createToken(registry, 'fixture-user', 'fixture-password').getDockerAuth());
            assertMaskedWithoutVariable(lines, encodedCredentials);
        });

        it('getDockerAuth() returns the same auth entry as before', () => {
            const { result } = captureStdout(() => createToken(registry, 'fixture-user', 'fixture-password').getDockerAuth());
            assert.strictEqual(result, `{ "${registry}": {"auth": "${encodedCredentials}", "email": "${email}" } }`);
        });
    });

    describe('ContainerConnection registry login', () => {
        const originalGetVariable = tl.getVariable;
        const originalDockerConfig = process.env['DOCKER_CONFIG'];
        let tempRoot: string;

        function readAuths(): any {
            const configPath = path.join(process.env['DOCKER_CONFIG'], 'config.json');
            return JSON.parse(fs.readFileSync(configPath, 'utf-8')).auths;
        }

        beforeEach(() => {
            tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-auth-'));
            (tl as any).getVariable = (name: string) =>
                name === 'agent.tempDirectory' ? tempRoot : originalGetVariable(name);
            delete process.env['DOCKER_CONFIG'];
        });

        afterEach(() => {
            (tl as any).getVariable = originalGetVariable;
            if (originalDockerConfig === undefined) {
                delete process.env['DOCKER_CONFIG'];
            } else {
                process.env['DOCKER_CONFIG'] = originalDockerConfig;
            }
            tl.rmRF(tempRoot);
        });

        it('writes a new Docker config and cleans it up without setting a pipeline variable', () => {
            const encodedCredentials = encode('fixture-user', 'fixture-password');
            const connection = new ContainerConnection(false);

            const opened = captureStdout(() => connection.open(undefined, createToken('testregistry.example.io', 'fixture-user', 'fixture-password'), true));
            assert.ok(process.env['DOCKER_CONFIG'].startsWith(path.join(tempRoot, 'DockerConfig_')),
                'the Docker config should be written to the agent temp directory');
            assertMaskedWithoutVariable(opened.lines, encodedCredentials);
            assert.strictEqual(readAuths()['testregistry.example.io'].auth, encodedCredentials);

            captureStdout(() => connection.close(true, 'build'));
            assert.strictEqual(fs.readdirSync(tempRoot).filter(name => name.startsWith('DockerConfig_')).length, 0);
            assert.ok(!process.env['DOCKER_CONFIG']);
        });

        it('adds a second registry to an existing Docker config without setting a pipeline variable', () => {
            const firstConnection = new ContainerConnection(false);
            captureStdout(() => firstConnection.open(undefined, createToken('first.example.io', 'first-user', 'first-password'), true));
            assert.ok(process.env['DOCKER_CONFIG'].startsWith(path.join(tempRoot, 'DockerConfig_')),
                'the Docker config should be written to the agent temp directory');

            const encodedCredentials = encode('second-user', 'second-password');
            const secondConnection = new ContainerConnection(false);
            const opened = captureStdout(() => secondConnection.open(undefined, createToken('second.example.io', 'second-user', 'second-password'), true));

            assertMaskedWithoutVariable(opened.lines, encodedCredentials);
            const auths = readAuths();
            assert.strictEqual(auths['first.example.io'].auth, encode('first-user', 'first-password'));
            assert.strictEqual(auths['second.example.io'].auth, encodedCredentials);
        });
    });
}
