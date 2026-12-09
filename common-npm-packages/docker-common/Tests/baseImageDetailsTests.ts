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

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "docker-common-base-image-"));
        dockerFilePath = path.join(directory, "Dockerfile");
        fs.writeFileSync(dockerFilePath, "");
        connection = new ContainerConnection(false);
        connection.createCommand = () => {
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

    it("resolves chained stage aliases and returns the prefixed digest", () => {
        const hash = "b".repeat(64);
        fs.writeFileSync(dockerFilePath, [
            `FROM example.com/base:latest@sha256:${hash} AS base`,
            "FROM base AS intermediate",
            "FROM intermediate"
        ].join("\n"));

        const details = containerImageUtils.getBaseImageDetailsFromDockerFile(dockerFilePath);

        assert.deepStrictEqual(details, { name: "example.com/base:latest", digest: `sha256:${hash}` });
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
    });
}
