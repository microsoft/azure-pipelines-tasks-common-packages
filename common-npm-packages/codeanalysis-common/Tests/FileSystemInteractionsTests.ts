import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { FileSystemInteractions } from '../Common/FileSystemInteractions';

export function FileSystemInteractionsTests() {
    let tempDirectory: string;
    let destination: string;

    beforeEach(() => {
        tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'codeanalysis-copy-'));
        destination = path.join(tempDirectory, 'artifact.xml');
    });

    afterEach(() => {
        fs.rmSync(tempDirectory, { recursive: true, force: true });
    });

    it('copies the exact report filename without expanding glob characters', () => {
        const source = path.join(tempDirectory, 'report [1].xml');
        fs.writeFileSync(source, 'literal report');
        fs.writeFileSync(path.join(tempDirectory, 'report 1.xml'), 'different report');

        FileSystemInteractions.copyFile(source, destination);

        assert.strictEqual(fs.readFileSync(destination, 'utf8'), 'literal report');
    });

    it('overwrites an existing artifact', () => {
        const source = path.join(tempDirectory, 'report.xml');
        fs.writeFileSync(source, 'new report');
        fs.writeFileSync(destination, 'previous report');

        FileSystemInteractions.copyFile(source, destination);

        assert.strictEqual(fs.readFileSync(destination, 'utf8'), 'new report');
    });

    it('reports a missing source without modifying an existing artifact', () => {
        const source = path.join(tempDirectory, 'missing.xml');
        fs.writeFileSync(destination, 'previous report');

        assert.throws(() => FileSystemInteractions.copyFile(source, destination), { code: 'ENOENT' });
        assert.strictEqual(fs.readFileSync(destination, 'utf8'), 'previous report');
    });
}
