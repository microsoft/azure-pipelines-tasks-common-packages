import assert = require("assert");
import { getBaseImageName } from "../containerimageutils";

export function runBaseImageNameTests() {
    const digest = `sha256:${"a".repeat(64)}`;
    const cases: { name: string; dockerfile: string; expected: string | null }[] = [
        {
            name: "keeps an image name without adding an implicit tag",
            dockerfile: "FROM ubuntu\n",
            expected: "ubuntu"
        },
        {
            name: "preserves the registry port, repository path, and explicit tag",
            dockerfile: "FROM registry.example.com:5000/team/base:1.0\n",
            expected: "registry.example.com:5000/team/base:1.0"
        },
        {
            name: "strips a digest while retaining the tag",
            dockerfile: `FROM example.com/base:1.0@${digest}\n`,
            expected: "example.com/base:1.0"
        },
        {
            name: "strips a digest from an untagged reference",
            dockerfile: `FROM example.com/base@${digest}\n`,
            expected: "example.com/base"
        },
        {
            name: "handles mixed-case instructions and stage aliases",
            dockerfile: "fRoM alpine:3.20 aS Build\nFrOm bUiLd\n",
            expected: "alpine:3.20"
        },
        {
            name: "ignores comments and non-FROM instructions with LF line endings",
            dockerfile: [
                "# syntax=docker/dockerfile:1",
                "# FROM ignored:latest",
                "",
                "FROM alpine:3.20",
                'RUN echo "FROM ignored:latest"'
            ].join("\n"),
            expected: "alpine:3.20"
        },
        {
            name: "handles CRLF line endings and surrounding whitespace",
            dockerfile: "\r\n\tFROM alpine:3.20 AS base  \r\n  FROM base\t\r\n",
            expected: "alpine:3.20"
        },
        {
            name: "resolves chained stage aliases to the original pinned image name",
            dockerfile: `FROM example.com/base:1.0@${digest} AS base\nFROM base AS runtime\nFROM runtime`,
            expected: "example.com/base:1.0"
        },
        {
            name: "uses the final external base rather than a copied build stage",
            dockerfile: "FROM golang:1.23 AS build\nFROM alpine:3.20\nCOPY --from=build /app /app\n",
            expected: "alpine:3.20"
        },
        {
            name: "resolves an earlier alias rather than the most recent stage",
            dockerfile: "FROM alpine:3.20 AS base\nFROM debian:12 AS unrelated\nFROM base\n",
            expected: "alpine:3.20"
        },
        {
            name: "returns scratch for a final scratch stage",
            dockerfile: "FROM golang:1.23 AS build\nFROM scratch\nCOPY --from=build /app /app\n",
            expected: "scratch"
        },
        {
            name: "does not substitute an ARG default into the base image",
            dockerfile: "ARG BASE=alpine:3.20\nFROM ${BASE}\n",
            expected: null
        },
        {
            name: "returns null when the base image tag contains an unresolved argument",
            dockerfile: "FROM alpine:${VERSION}\n",
            expected: null
        },
        {
            name: "returns null when there is no FROM instruction",
            dockerfile: "# FROM ignored:latest\nRUN echo hello\n",
            expected: null
        },
        {
            name: "returns null for an empty Dockerfile",
            dockerfile: "",
            expected: null
        }
    ];

    for (const testCase of cases) {
        it(testCase.name, () => {
            assert.strictEqual(getBaseImageName(testCase.dockerfile), testCase.expected);
        });
    }
}
