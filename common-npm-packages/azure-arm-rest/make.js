const fs = require('fs');
const path = require('path');

const util = require('../build-scripts/util');
const { downloadArchive } = require('../build-scripts/downloadArchive');

const buildPath = path.join(__dirname, './_build');
const openSSLUrls = {
    'openssl3.5.9': 'https://vstsagenttools.blob.core.windows.net/tools/openssl/3.5.9/M282/openssl.zip',
    'openssl3.5.10': 'https://vstsagenttools.blob.core.windows.net/tools/openssl/3.5.10/M284/openssl.zip'
};

fs.rmSync(buildPath, { recursive: true, force: true });
util.run(path.join(__dirname, 'node_modules/.bin/tsc') + ' --outDir ' + buildPath);

for (const relativePath of ['package.json', 'package-lock.json', 'module.json', 'Tests/package.json', 'Tests/package-lock.json', 'Strings', 'node_modules']) {
    fs.cpSync(path.join(__dirname, relativePath), path.join(buildPath, relativePath), { recursive: true, verbatimSymlinks: true });
}

for (const version in openSSLUrls) {
    const openSSLDirectoryPath = path.join(__dirname, '_download', version);
    const targetPath = downloadArchive(openSSLUrls[version], openSSLDirectoryPath);
    fs.cpSync(targetPath, path.join(buildPath, version), { recursive: true });
}