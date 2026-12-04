import tl = require('azure-pipelines-task-lib/task');
import path = require('path');
import Q = require('q');
import fs = require('fs');
import StreamZip = require('node-stream-zip');
import tr = require('azure-pipelines-task-lib/toolrunner');
import { VsoCommandMode } from 'azure-pipelines-task-lib/externaloutput';
var archiver = require('archiver');

const deleteDir = (path: string) => tl.exist(path) && tl.rmRF(path);

const extractWindowsZip = async (fromFile: string, toDir: string, vsoCommandMode: VsoCommandMode) => {
    let forceUsePSUnzip: string = process.env['ADO_FORCE_USE_PSUNZIP'] || 'false'
    tl.debug(`ADO_FORCE_USE_PSUNZIP = '${forceUsePSUnzip}'`)
    if (forceUsePSUnzip.toLowerCase() === 'true') {
        await extractUsingPowerShell(fromFile, toDir, vsoCommandMode);
    } else {
        await extractUsing7zip(fromFile, toDir, vsoCommandMode);
    }
}

const extractUsingPowerShell = async (fromFile: string, toDir: string, vsoCommandMode: VsoCommandMode) => {
    const outputOptions: tl.ExternalOutputOptions = { source: 'repository', vsoCommandMode };
    tl.debugExternalOutput(`Using PowerShell for extracting zip ${fromFile}`, outputOptions);
    const literalZipPathFixEnabled = tl.getPipelineFeature('LiteralZipPathFixEnabled');
    const command = literalZipPathFixEnabled
        ? 'Expand-Archive -LiteralPath $env:AZURE_PIPELINES_ARCHIVE_SOURCE_PATH -DestinationPath $env:AZURE_PIPELINES_ARCHIVE_DESTINATION_PATH -Force -ErrorAction Stop'
        : `Expand-Archive -Path "${fromFile}" -DestinationPath "${toDir}" -Force`;
    if (literalZipPathFixEnabled) {
        tl.debug(`Command to execute: '${command}'`);
    } else {
        tl.debugExternalOutput(`Command to execute: '${command}'`, outputOptions);
    }
    let powershellPath: string = ''
    let packageSizeInMB: number = 0

    try {
        let packageStats: fs.Stats = fs.statSync(fromFile)
        // size in mb
        packageSizeInMB = Math.floor(packageStats.size / 1024 / 1024)
    }
    catch (error) {
        tl.debug("Error occurred while trying to calculate package size in MB.")
        tl.debugExternalOutput(String(error), outputOptions);
        packageSizeInMB = -1
    }

    tl.debug(`Package Size = '${packageSizeInMB}' MB`)

    // We prefer to decompress usng powershell core (pwsh.exe) rather than windows powershell (powershell.exe)
    // because of pwsh offers significantly better performance. But on private agents, the presence of pwsh
    // is not guaranteed. And so, if we are not able to find pwsh.exe, we fall back to powershell.exe
    try {
        powershellPath = tl.which('pwsh', true)
    }
    catch (error) {
        tl.debug(`Tool 'pwsh' not found. Error: ${error}`)
        tl.debug("PowerShell core is not available on agent machine. Falling back to using Windows PowerShell.")
        console.log(tl.loc('PwshNotAvailable'))
        powershellPath = tl.which('powershell', true)
    }

    tl.debug(`Powershell path: '${powershellPath}'`)

    let powershell = tl.tool(powershellPath)
                        .arg('-NoLogo')
                        .arg('-NoProfile')
                        .arg('-NonInteractive')
                        .arg('-Command')
                        .arg(command);

    let options = <tr.IExecOptions>{
        failOnStdErr: false,
        errStream: process.stdout,
        outStream: process.stdout,
        ignoreReturnCode: true,
        ...(literalZipPathFixEnabled && {
            env: {
                ...process.env,
                AZURE_PIPELINES_ARCHIVE_SOURCE_PATH: fromFile,
                AZURE_PIPELINES_ARCHIVE_DESTINATION_PATH: toDir
            }
        }),
        externalOutput: { source: 'childProcess', vsoCommandMode }
    };

    let startTimeInSeconds: number = 0
    let endTimeInSeconds: number = 0

    startTimeInSeconds = Math.round(Date.now() / 1000)
    let exitCode: number = await powershell.exec(options);
    endTimeInSeconds = Math.round(Date.now() / 1000)
    let timeToExtractInSeconds: number = endTimeInSeconds - startTimeInSeconds
    tl.debug(`Time to extract msbuild package in seconds = '${timeToExtractInSeconds}'`)

    let telemetry: string = `{ "PackageSizeInMB": "${packageSizeInMB}", "TimeToExtractInSeconds": "${timeToExtractInSeconds}" }`
    tl.debug(`telemetry = '${telemetry}'`)

    console.log(`##vso[telemetry.publish area=TaskHub;feature=MSBuildPackageExtraction]${telemetry}`)

    if (exitCode !== 0) {
        throw("Archive extraction using powershell failed.");
    }
}

const extractUsing7zip = async (fromFile: string, toDir: string, vsoCommandMode: VsoCommandMode) => {
    let win7zipLocation: string;

    if (tl.getPipelineFeature("Use7zV2501InWebDeploymentCommonPackage")) {
        win7zipLocation = path.join(__dirname, '7zip25/7zip/7z.exe');
    }
    else{
        win7zipLocation =  path.join(__dirname, '7zip24/7zip/7z.exe');
    }

    tl.debug(`Using 7zip tool from ${win7zipLocation} for extracting`);

    await tl.tool(win7zipLocation)
        .arg([ 'x', `-o${toDir}`, fromFile ])
        .exec({ externalOutput: { source: 'childProcess', vsoCommandMode } });
}

const extractUsingUnzip = async (fromFile: string, toDir: string, vsoCommandMode: VsoCommandMode) => {
    tl.debug('Using unzip tool for extracting');
    var unzipToolLocation = tl.which('unzip', true);
    await tl.tool(unzipToolLocation)
        .arg([ fromFile, '-d', toDir ])
        .exec({ externalOutput: { source: 'childProcess', vsoCommandMode } });
}

export async function unzip(zipFileLocation: string, unzipDirLocation: string, vsoCommandMode: VsoCommandMode = 'disabled') {
    const outputOptions: tl.ExternalOutputOptions = { source: 'repository', vsoCommandMode };
    deleteDir(unzipDirLocation);

    const isWin = tl.getPlatform() === tl.Platform.Windows;
    tl.debug('windows platform: ' + isWin);

    tl.debugExternalOutput('extracting ' + zipFileLocation + ' to ' + unzipDirLocation, outputOptions);
    if (isWin) {
        await extractWindowsZip(zipFileLocation, unzipDirLocation, vsoCommandMode);
    }
    else{
        await extractUsingUnzip(zipFileLocation, unzipDirLocation, vsoCommandMode);
    }

    tl.debugExternalOutput('extracted ' + zipFileLocation + ' to ' + unzipDirLocation + ' Successfully', outputOptions);
}

export async function archiveFolder(folderPath, targetPath, zipName) {
    var defer = Q.defer();
    tl.debug('Archiving ' + folderPath + ' to ' + zipName);
    var outputZipPath = path.join(targetPath, zipName);
    var output = fs.createWriteStream(outputZipPath);
    var archive = archiver('zip');
    output.on('close', function () {
        tl.debug('Successfully created archive ' + zipName);
        defer.resolve(outputZipPath);
    });

    output.on('error', function(error) {
        defer.reject(error);
    });

    archive.pipe(output);
    archive.directory(folderPath, '/');
    archive.finalize();

    return defer.promise;
}

/**
 *  Returns array of files present in archived package
 */
export async function getArchivedEntries(archivedPackage: string)  {
    var deferred = Q.defer();
    const zip = new StreamZip.async({
        file: archivedPackage,
        skipEntryNameValidation: true
    });
    zip.entries().then(entries => {
        var packageConmponent = {
            'entries': Object.keys(entries)
        }
        zip.close();
        deferred.resolve(packageConmponent);
    }).catch(error => {
        deferred.reject(error);
    });
    return deferred.promise;
}

export function checkIfFilesExistsInZip(archivedPackage: string, files: string[]): Promise<boolean> {
    return new Promise((resolve, reject) => {
        for (let i = 0; i < files.length; i++) {
            files[i] = files[i].toLowerCase();
        }

        const zip = new StreamZip({
            file: archivedPackage,
            storeEntries: true,
            skipEntryNameValidation: true
        });

        zip.on('ready', () => {
            let fileCount = 0;
            for (let entry in zip.entries()) {
                if (files.indexOf(entry.toLowerCase()) !== -1) {
                    fileCount++;
                }
            }

            zip.close();
            resolve(fileCount === files.length);
        });

        zip.on('error', error => {
            reject(error);
        });
    });
}
