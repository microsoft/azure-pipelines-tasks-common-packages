import * as tl from "azure-pipelines-task-lib/task";
import * as fs from "fs";
import * as crypto from "crypto";
import * as ltx from "ltx";

import * as auth from "./Authentication";
import { INuGetXmlHelper } from "./INuGetXmlHelper";
import * as ngToolRunner from './NuGetToolRunner2';

function decodeSourceName(elementName: string): string {
    // NuGet uses XmlConvert to escape source names. Decode once so escaped literal sequences remain literal.
    return elementName.replace(/_[xX]([0-9a-f]{8}|[0-9a-f]{4})_/gi, (escape, hex: string) => {
        const codePoint = parseInt(hex, 16);
        return codePoint <= 0x10FFFF ? String.fromCodePoint(codePoint) : escape;
    });
}

export class NuGetExeXmlHelper implements INuGetXmlHelper {
    constructor(
        private _nugetPath: string,
        private _nugetConfigPath: string,
        private _authInfo: auth.NuGetExtendedAuthInfo,
        private _environmentSettings: ngToolRunner.NuGetEnvironmentSettings
    ) {
    }

    AddSourceToNuGetConfig(name: string, source: string, username?: string, password?: string): void {
        let nugetTool = ngToolRunner.createNuGetToolRunner(this._nugetPath, this._environmentSettings, this._authInfo);
        nugetTool.arg("sources");
        nugetTool.arg("Add");
        nugetTool.arg("-NonInteractive");
        nugetTool.arg("-Name");
        nugetTool.arg(name);
        nugetTool.arg("-Source");
        nugetTool.arg(source);
        nugetTool.arg("-ConfigFile");
        nugetTool.arg(this._nugetConfigPath);

        let tempPassword: string | undefined;
        if (username || password) {
            if (!username || !password) {
                tl.debug('Adding NuGet source with username and password, but one of them is missing.');
            }

            tl.debug('Adding NuGet source with username and temp password');
            tempPassword = `password-${crypto.randomBytes(16).toString("hex")}`;
            nugetTool.arg("-Username");
            nugetTool.arg(username);
            nugetTool.arg("-Password");
            nugetTool.arg(tempPassword);
            // temp password must be stored in clear text so that it can be found and replaced
            // temp password is needed because we don't want to call nuget with a real token
            nugetTool.arg("-StorePasswordInClearText");
        }

        // short run, use execSync
        nugetTool.execSync();

        if (tempPassword !== undefined) {
            tl.debug('Replacing the temp password with the actual password');
            let xmlString = fs.readFileSync(this._nugetConfigPath).toString();

            // strip BOM; xml parser doesn't like it
            if (xmlString.charCodeAt(0) === 0xFEFF) {
                xmlString = xmlString.substr(1);
            }

            const xml = ltx.parse(xmlString);
            const markerOccurrences = xmlString.split(tempPassword).length - 1;
            const sourceName = name.toLowerCase();
            const matchingSources = xml.getChildren("packageSources")
                .flatMap(section => section.getChildren("add"))
                .filter(entry => entry.attrs.key?.toLowerCase() === sourceName);
            const matchingGroups = xml.getChildren("packageSourceCredentials")
                .flatMap(section => section.getChildElements())
                .filter(group => decodeSourceName(group.name).toLowerCase() === sourceName);
            const passwords = matchingGroups.length === 1
                ? matchingGroups[0].getChildren("add").filter(entry => entry.attrs.key === "ClearTextPassword")
                : [];

            if (markerOccurrences !== 1 || xml.name.toLowerCase() !== "configuration" || matchingSources.length !== 1
                || passwords.length !== 1 || passwords[0].attrs.value !== tempPassword) {
                tl.debug('Unable to locate a unique NuGet source credential to update.');
                return;
            }

            passwords[0].attrs.value = password;
            fs.writeFileSync(this._nugetConfigPath, xml.toString());
            tl.debug('Successfully updated tempNuget.config');
        }
    }

    RemoveSourceFromNuGetConfig(name: string): void {
        let nugetTool = ngToolRunner.createNuGetToolRunner(this._nugetPath, this._environmentSettings, this._authInfo);

        nugetTool.arg("sources");
        nugetTool.arg("Remove");
        nugetTool.arg("-NonInteractive");
        nugetTool.arg("-Name");
        nugetTool.arg(name);
        nugetTool.arg("-ConfigFile");
        nugetTool.arg(this._nugetConfigPath);

        // short run, use execSync
        nugetTool.execSync();
    }

    SetApiKeyInNuGetConfig(source: string, apiKey: string): void {
        let nugetTool = ngToolRunner.createNuGetToolRunner(this._nugetPath, this._environmentSettings, this._authInfo);
        nugetTool.arg("setapikey");
        nugetTool.arg(apiKey);
        nugetTool.arg("-NonInteractive");
        nugetTool.arg("-Source");
        nugetTool.arg(source);
        nugetTool.arg("-ConfigFile");
        nugetTool.arg(this._nugetConfigPath);

        // short run, use execSync
        nugetTool.execSync();
    }
}
