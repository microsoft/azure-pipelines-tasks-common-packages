import assert = require("assert");
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import ContainerConnection from "../containerconnection";
import * as containerImageUtils from "../containerimageutils";
import * as pipelineUtils from "../pipelineutils";

export function runBaseImageDetailsTests() {
    let directory: string;
    let dockerFilePath: string;
    let connection: ContainerConnection;
    let dockerCommandCount: number;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "docker-common-base-image-"));
        dockerFilePath = path.join(directory, "Dockerfile");
        fs.writeFileSync(dockerFilePath, "");
        dockerCommandCount = 0;
        connection = new ContainerConnection(false);
        // getImageDigest() swallows exceptions, so tests must assert on dockerCommandCount.
        connection.createCommand = () => {
            dockerCommandCount++;
            throw new Error("Docker commands should not run when parsing a pinned base image");
        };
    });

    afterEach(() => {
        fs.unlinkSync(dockerFilePath);
        fs.rmdirSync(directory);
    });

    it("returns null for an empty Dockerfile", () => {
        assert.strictEqual(
            containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath),
            null
        );
    });

    it("returns the digest when no connection is supplied", () => {
        const digest = `sha256:${"c".repeat(64)}`;
        fs.writeFileSync(dockerFilePath, `FROM example.com/base:latest@${digest}\n`);
        const expected = { name: "example.com/base:latest", digest };

        let details = containerImageUtils.getBaseImageDetialsFromDockerFIle(dockerFilePath);
        assert.deepStrictEqual(details, expected);

        details = containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath);
        assert.deepStrictEqual(details, expected);
    });

    for (const algorithm of ["sha256", "sha512"]) {
        it(`preserves the ${algorithm} prefix from a pinned digest`, () => {
            const hash = "a".repeat(algorithm === "sha256" ? 64 : 128);
            fs.writeFileSync(dockerFilePath, `FROM example.com/base:latest@${algorithm}:${hash}\n`);

            const details = containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath);

            assert.deepStrictEqual(details, { name: "example.com/base:latest", digest: `${algorithm}:${hash}` });
        });
    }

    describe("multistage Dockerfiles", () => {
        const buildDigest = `sha256:${"a".repeat(64)}`;
        const runtimeDigest = `sha512:${"b".repeat(128)}`;
        const cases = [
            {
                name: "resolves chained stage aliases and returns the prefixed digest",
                lines: [
                    `FROM example.com/base:latest@${buildDigest} AS base`,
                    "FROM base AS intermediate",
                    "FROM intermediate"
                ],
                expected: { name: "example.com/base:latest", digest: buildDigest }
            },
            {
                name: "uses the final pinned external image, not the copied build stage",
                lines: [
                    `FROM example.com/build:1.0@${buildDigest} AS build`,
                    "RUN make app",
                    `FROM example.com/runtime:2.0@${runtimeDigest}`,
                    "COPY --from=build /app /app"
                ],
                expected: { name: "example.com/runtime:2.0", digest: runtimeDigest }
            },
            {
                name: "does not carry a build-stage digest into a tag-only runtime stage",
                lines: [
                    `FROM example.com/build:1.0@${buildDigest} AS build`,
                    "FROM example.com/runtime:2.0",
                    "COPY --from=build /app /app"
                ],
                expected: { name: "example.com/runtime:2.0", digest: null }
            },
            {
                name: "resolves an earlier stage alias instead of the most recent stage",
                lines: [
                    `FROM example.com/runtime:2.0@${runtimeDigest} AS runtime`,
                    `FROM example.com/build:1.0@${buildDigest} AS build`,
                    "FROM runtime AS final",
                    "COPY --from=build /app /app"
                ],
                expected: { name: "example.com/runtime:2.0", digest: runtimeDigest }
            },
            {
                name: "resolves aliases of a digest-only base image",
                lines: [
                    `FROM example.com/runtime@${runtimeDigest} AS runtime`,
                    "FROM runtime AS final",
                    "RUN echo ready"
                ],
                expected: { name: "example.com/runtime", digest: runtimeDigest }
            },
            {
                name: "returns scratch without inheriting the build-stage digest",
                lines: [
                    `FROM example.com/build:1.0@${buildDigest} AS build`,
                    "FROM scratch",
                    "COPY --from=build /app /app"
                ],
                expected: { name: "scratch", digest: null }
            }
        ];

        for (const testCase of cases) {
            it(testCase.name, () => {
                fs.writeFileSync(dockerFilePath, testCase.lines.join("\n"));

                const details = containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath);

                assert.deepStrictEqual(details, testCase.expected);
            });
        }
    });

    it("returns a null digest for a tag-only base image", () => {
        fs.writeFileSync(dockerFilePath, "FROM example.com/base:latest\n");

        const details = containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath);

        assert.deepStrictEqual(details, { name: "example.com/base:latest", digest: null });
    });

    it("returns the untagged name and prefixed digest for a digest-only base image", () => {
        const hash = "e".repeat(64);
        fs.writeFileSync(dockerFilePath, `FROM example.com/base@sha256:${hash}\n`);

        const details = containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath);

        assert.deepStrictEqual(details, { name: "example.com/base", digest: `sha256:${hash}` });
    });

    it("emits the prefixed pinned digest in the image.base.digest label", () => {
        const hash = "d".repeat(64);
        fs.writeFileSync(dockerFilePath, `FROM example.com/base:latest@sha256:${hash}\n`);

        const labels = pipelineUtils.getDefaultLabels(false, true, dockerFilePath, connection);

        assert.deepStrictEqual(labels.filter(label => label.startsWith("image.base.")), [
            "image.base.ref.name=example.com/base:latest",
            `image.base.digest=sha256:${hash}`
        ]);
        assert.strictEqual(dockerCommandCount, 0);
    });

    it("emits the inspected digest in the image.base.digest label for a tag-only base image", () => {
        const digest = `sha256:${"f".repeat(64)}`;
        fs.writeFileSync(dockerFilePath, "FROM example.com/base:latest\n");
        const commands: string[][] = [];
        connection.createCommand = () => {
            const args: string[] = [];
            commands.push(args);
            return {
                arg: (value: string) => { args.push(value); },
                execSync: () => ({
                    code: 0,
                    error: null,
                    stderr: "",
                    stdout: args[0] === "inspect"
                        ? JSON.stringify([{ RepoDigests: [`example.com/base@${digest}`] }])
                        : ""
                })
            } as any;
        };

        const labels = pipelineUtils.getDefaultLabels(false, true, dockerFilePath, connection);

        assert.deepStrictEqual(labels.filter(label => label.startsWith("image.base.")), [
            "image.base.ref.name=example.com/base:latest",
            `image.base.digest=${digest}`
        ]);
        assert.deepStrictEqual(commands, [
            ["pull", "example.com/base:latest"],
            ["inspect", "example.com/base:latest"]
        ]);
    });
}
