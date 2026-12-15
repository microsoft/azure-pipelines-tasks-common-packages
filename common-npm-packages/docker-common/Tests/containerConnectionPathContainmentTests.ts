import assert = require("assert");
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

process.env['INPUT_BUILDCONTEXT'] = '/tmp/build';
process.env['SYSTEM_DEFAULTWORKINGDIRECTORY'] = '/tmp/work';

import * as tl from "azure-pipelines-task-lib/task";
import ContainerConnection, {
    DOCKER_CONFIG_CANONICAL_PATH_CONTAINMENT_PIPELINE_FEATURE
} from "../containerconnection";
import RegistryServerAuthenticationToken from "../registryauthenticationprovider/registryauthenticationtoken";

export function runContainerConnectionPathContainmentTests() {

    describe('ContainerConnection.isPathInTempDirectory() canonical path containment', () => {
        const originalGetVariable = tl.getVariable;
        const originalGetPipelineFeature = tl.getPipelineFeature;
        let tempRoot: string;
        let outsideRoot: string;
        let createdDirs: string[];

        beforeEach(() => {
            tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ccpath-temp-'));
            outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ccpath-outside-'));
            createdDirs = [tempRoot, outsideRoot];

            (tl as any).getVariable = (name: string) =>
                name === 'agent.tempDirectory' ? tempRoot : originalGetVariable(name);
        });

        afterEach(() => {
            (tl as any).getVariable = originalGetVariable;
            (tl as any).getPipelineFeature = originalGetPipelineFeature;
            createdDirs.forEach(dir => tl.rmRF(dir));
        });

        function setFlag(enabled: boolean) {
            (tl as any).getPipelineFeature = (featureName: string) =>
                featureName === DOCKER_CONFIG_CANONICAL_PATH_CONTAINMENT_PIPELINE_FEATURE
                    ? enabled
                    : originalGetPipelineFeature(featureName);
        }

        function callIsPathInTempDirectory(candidatePath: string): boolean {
            const connection = new ContainerConnection(false);
            return (connection as any).isPathInTempDirectory(candidatePath);
        }

        // A directory junction (Windows) / directory symlink (POSIX) inside temp that
        // points outside it. Junctions don't need elevation or Developer Mode on Windows.
        function createEscapingLink(): string {
            const outsideFile = path.join(outsideRoot, 'config.json');
            fs.writeFileSync(outsideFile, '{}');
            const linkDir = path.join(tempRoot, 'DockerConfig_link');
            fs.symlinkSync(outsideRoot, linkDir, 'junction');
            return path.join(linkDir, 'config.json');
        }

        describe('flag ON (fixed behavior)', () => {
            beforeEach(() => setFlag(true));

            it('accepts a real path inside the temp directory', () => {
                const realFile = path.join(tempRoot, 'config.json');
                fs.writeFileSync(realFile, '{}');
                assert.strictEqual(callIsPathInTempDirectory(realFile), true);
            });

            it('accepts a child whose name starts with ".."', () => {
                const childDir = path.join(tempRoot, '..cache');
                fs.mkdirSync(childDir);
                const childFile = path.join(childDir, 'config.json');
                fs.writeFileSync(childFile, '{}');
                assert.strictEqual(callIsPathInTempDirectory(childFile), true);
            });

            it('rejects the temp directory itself', () => {
                assert.strictEqual(callIsPathInTempDirectory(tempRoot), false);
            });

            it('rejects a direct path outside the temp directory', () => {
                const outsideFile = path.join(outsideRoot, 'config.json');
                fs.writeFileSync(outsideFile, '{}');
                assert.strictEqual(callIsPathInTempDirectory(outsideFile), false);
            });

            it('rejects a sibling directory with a prefix-matching name', () => {
                const siblingRoot = tempRoot + '2';
                fs.mkdirSync(siblingRoot);
                createdDirs.push(siblingRoot);
                const siblingFile = path.join(siblingRoot, 'config.json');
                fs.writeFileSync(siblingFile, '{}');
                assert.strictEqual(callIsPathInTempDirectory(siblingFile), false);
            });

            it('rejects a link inside temp that resolves outside temp', () => {
                const linkedFile = createEscapingLink();
                assert.strictEqual(callIsPathInTempDirectory(linkedFile), false,
                    "a link lexically under temp but resolving outside it must be rejected");
            });

            it('rejects a path requiring .. traversal out of temp', () => {
                fs.writeFileSync(path.join(outsideRoot, 'config.json'), '{}');
                const traversalPath = tempRoot + path.sep + '..' + path.sep + path.basename(outsideRoot) + path.sep + 'config.json';
                assert.strictEqual(callIsPathInTempDirectory(traversalPath), false);
            });

            it('returns false for a non-existent path instead of throwing', () => {
                const missing = path.join(tempRoot, 'does-not-exist.json');
                assert.strictEqual(callIsPathInTempDirectory(missing), false);
            });

            it('returns false for an empty path', () => {
                assert.strictEqual(callIsPathInTempDirectory(''), false);
            });

            it('accepts a DockerConfig_<ts> directory (the logout cleanup caller passes a directory)', () => {
                const configDir = path.join(tempRoot, 'DockerConfig_123');
                fs.mkdirSync(configDir);
                assert.strictEqual(callIsPathInTempDirectory(configDir), true);
            });

            it('accepts a real config when the temp directory itself is reached through a link', () => {
                const linkedTemp = path.join(outsideRoot, 'temp-link');
                fs.symlinkSync(tempRoot, linkedTemp, 'junction');
                (tl as any).getVariable = (name: string) =>
                    name === 'agent.tempDirectory' ? linkedTemp : originalGetVariable(name);
                fs.writeFileSync(path.join(tempRoot, 'config.json'), '{}');
                assert.strictEqual(callIsPathInTempDirectory(path.join(linkedTemp, 'config.json')), true);
            });

            ['EACCES', 'ELOOP', 'EPERM'].forEach(code => {
                it(`fails closed without throwing when realpathSync raises ${code}`, () => {
                    const realFile = path.join(tempRoot, 'config.json');
                    fs.writeFileSync(realFile, '{}');
                    const originalRealpathSync = fs.realpathSync;
                    (fs as any).realpathSync = () => {
                        const err: any = new Error(code);
                        err.code = code;
                        throw err;
                    };
                    try {
                        assert.strictEqual(callIsPathInTempDirectory(realFile), false);
                    } finally {
                        (fs as any).realpathSync = originalRealpathSync;
                    }
                });
            });
        });

        describe('flag OFF (legacy) - documents pre-fix behavior', () => {
            beforeEach(() => setFlag(false));

            it('accepts a real path inside the temp directory', () => {
                const realFile = path.join(tempRoot, 'config.json');
                fs.writeFileSync(realFile, '{}');
                assert.strictEqual(callIsPathInTempDirectory(realFile), true);
            });

            it('rejects a direct path outside the temp directory', () => {
                const outsideFile = path.join(outsideRoot, 'config.json');
                fs.writeFileSync(outsideFile, '{}');
                assert.strictEqual(callIsPathInTempDirectory(outsideFile), false);
            });

            it('returns the same falsy values as before for undefined, null and empty input', () => {
                assert.strictEqual((new ContainerConnection(false) as any).isPathInTempDirectory(undefined), undefined);
                assert.strictEqual((new ContainerConnection(false) as any).isPathInTempDirectory(null), null);
                assert.strictEqual((new ContainerConnection(false) as any).isPathInTempDirectory(''), '');
            });

            it('legacy: accepts a link inside temp that resolves outside temp (lexical check)', () => {
                const linkedFile = createEscapingLink();
                assert.strictEqual(callIsPathInTempDirectory(linkedFile), true,
                    "legacy state intentionally reproduces the symlink bypass - startsWith() " +
                    "only checks the literal path text, not where the link resolves");
            });
        });

        describe('through open() and close() with DOCKER_CONFIG pointing at an escaping link', () => {
            const originalDockerConfig = process.env['DOCKER_CONFIG'];
            const outsideConfigContent = '{"auths":{}}';
            let linkDir: string;
            let outsideConfigFile: string;

            function createToken(): RegistryServerAuthenticationToken {
                return new RegistryServerAuthenticationToken('user', 'pass', 'testregistry.example.io', 'user@example.com', 'VSTS');
            }

            function hasRegistryAuth(configFile: string): boolean {
                const config = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
                return !!(config.auths && config.auths['testregistry.example.io']);
            }

            function listDockerConfigDirs(): string[] {
                return fs.readdirSync(tempRoot).filter(name => name.startsWith('DockerConfig_') && name !== 'DockerConfig_link');
            }

            beforeEach(() => {
                const linkedFile = createEscapingLink();
                linkDir = path.dirname(linkedFile);
                outsideConfigFile = path.join(outsideRoot, 'config.json');
                fs.writeFileSync(outsideConfigFile, outsideConfigContent);
                process.env['DOCKER_CONFIG'] = linkDir;
            });

            afterEach(() => {
                if (originalDockerConfig === undefined) {
                    delete process.env['DOCKER_CONFIG'];
                }
                else {
                    process.env['DOCKER_CONFIG'] = originalDockerConfig;
                }
            });

            it('flag ON: does not touch the config behind the link, and close() cleans up only its own config', () => {
                setFlag(true);
                const connection = new ContainerConnection(false);

                connection.open(undefined, createToken(), true);

                assert.strictEqual(fs.readFileSync(outsideConfigFile, 'utf-8'), outsideConfigContent,
                    "the config reached through the link must not be modified");
                const newConfigDirs = listDockerConfigDirs();
                assert.strictEqual(newConfigDirs.length, 1, "a fresh DockerConfig_<ts> directory should be created in temp");
                assert.ok(hasRegistryAuth(path.join(tempRoot, newConfigDirs[0], 'config.json')));
                assert.notStrictEqual(process.env['DOCKER_CONFIG'], linkDir);

                connection.close(true);

                assert.ok(fs.existsSync(outsideConfigFile), "close() must not delete anything behind the link");
                assert.strictEqual(fs.readFileSync(outsideConfigFile, 'utf-8'), outsideConfigContent);
                assert.strictEqual(listDockerConfigDirs().length, 0, "the DockerConfig_<ts> directory created by open() should be removed");
                assert.ok(!process.env['DOCKER_CONFIG'], "DOCKER_CONFIG should be cleared");
            });

            it('flag OFF (legacy): open() writes the credential through the link into the outside config', () => {
                setFlag(false);
                const connection = new ContainerConnection(false);

                connection.open(undefined, createToken(), true);

                assert.ok(hasRegistryAuth(outsideConfigFile),
                    "legacy state intentionally writes through the link; this documents what the flag prevents");
                assert.strictEqual(listDockerConfigDirs().length, 0);
            });
        });
    });
}
