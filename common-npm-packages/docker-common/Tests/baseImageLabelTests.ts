import assert = require("assert");
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ToolRunner } from "azure-pipelines-task-lib/toolrunner";
import ContainerConnection from "../containerconnection";
import * as containerImageUtils from "../containerimageutils";
import * as pipelineUtils from "../pipelineutils";

class TestConnection extends ContainerConnection {
    public commandCount = 0;

    constructor(private repoDigest: string) {
        super(false);
    }

    public createCommand(): ToolRunner {
        this.commandCount++;
        const command = new ToolRunner(process.execPath);
        command.execSync = () => ({
            code: 0,
            error: null,
            stdout: JSON.stringify([{ RepoDigests: [this.repoDigest] }]),
            stderr: ""
        });
        return command;
    }
}

export function runBaseImageLabelTests() {
    const digest = "a".repeat(64);
    let tempDir: string;
    let dockerfile: string;
    let collectionUri: string;

    before(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "docker-base-labels-"));
        dockerfile = path.join(tempDir, "Dockerfile");
        collectionUri = process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI;
        delete process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI;
    });

    after(() => {
        if (collectionUri === undefined) {
            delete process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI;
        } else {
            process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI = collectionUri;
        }
        fs.unlinkSync(dockerfile);
        fs.rmdirSync(tempDir);
    });

    [
        { name: "a directly pinned image", dockerfile: `FROM ubuntu:22.04@sha256:${digest}` },
        { name: "a pinned image through a stage alias", dockerfile: `FROM ubuntu:22.04@sha256:${digest} AS base\nFROM base` }
    ].forEach(testCase => {
        it(`preserves the full digest for ${testCase.name}`, () => {
            fs.writeFileSync(dockerfile, testCase.dockerfile);
            const connection = new TestConnection("");

            assert.deepStrictEqual(containerImageUtils.getBaseImageDetialsFromDockerFIle(dockerfile, connection), {
                name: "ubuntu:22.04",
                digest: `sha256:${digest}`
            });
            assert.deepStrictEqual(pipelineUtils.getDefaultLabels(false, true, dockerfile, connection), [
                "image.base.ref.name=ubuntu:22.04",
                `image.base.digest=sha256:${digest}`
            ]);
            assert.strictEqual(connection.commandCount, 0);
        });
    });

    it("keeps the inspected digest format for a tag-only image", () => {
        fs.writeFileSync(dockerfile, "FROM ubuntu:22.04");
        const connection = new TestConnection(`ubuntu@sha256:${digest}`);

        assert.deepStrictEqual(pipelineUtils.getDefaultLabels(false, true, dockerfile, connection), [
            "image.base.ref.name=ubuntu:22.04",
            `image.base.digest=sha256:${digest}`
        ]);
        assert.strictEqual(connection.commandCount, 2);
    });
}
