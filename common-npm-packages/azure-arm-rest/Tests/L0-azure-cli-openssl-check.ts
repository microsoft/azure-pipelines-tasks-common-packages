import assert = require('assert');
import { join } from 'path';

import { MockTestRunner } from 'azure-pipelines-task-lib/mock-test';
import { existsSync } from 'fs';

export function OpenSSLCheck(defaultTimeout = 2000) {
    if (process.platform !== 'win32') {
        console.log('Skipping OpenSSL tests on non-Windows platform');
        return;
    }

    [{
        openSSLVersion: '3.5.9',
        featureFlagValue: false
    }, {
        openSSLVersion: '3.5.10',
        featureFlagValue: true
    }].forEach(({ openSSLVersion, featureFlagValue }) => {
        it(`azure-arm-rest check openssl path openssl${openSSLVersion}`, function (done: Mocha.Done) {
            this.timeout(defaultTimeout);
            process.env['SYSTEM_DEBUG'] = 'true';
            process.env['DISTRIBUTEDTASK_TASKS_USELATESTOPENSSLINAZUREARMREST'] = featureFlagValue.toString();

            const tr = new MockTestRunner(join(__dirname, 'azure-cli-openssl-tests.js'));
            const openSSLRelativePath = join(`openssl${openSSLVersion}`, 'openssl.exe');
            const openSSLAbsolutePath = join(__dirname, '..', openSSLRelativePath);

            tr.runAsync()
                .then(() => {
                    assert(tr.stdOutContained(openSSLRelativePath), 'Should have printed: openssl path');
                    assert(tr.succeeded, 'Test runner should have succeeded');
                    assert(existsSync(openSSLAbsolutePath), `Should have existed openssl${openSSLVersion} at ${openSSLAbsolutePath}`);
                    done();
                })
                .catch((error) => {
                    console.log(tr.stdout);
                    console.log(tr.stderr);
                    done(error);
                });
        });
    });
}
