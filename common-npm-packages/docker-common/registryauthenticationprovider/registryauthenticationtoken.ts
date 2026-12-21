"use strict";

import * as tl from "azure-pipelines-task-lib/task";
const util = require('util');
import ACRAuthenticationTokenProvider from "./acrauthenticationtokenprovider"
import GenericAuthenticationTokenProvider from "./genericauthenticationtokenprovider";

export default class RegistryServerAuthenticationToken {

    // loginserver url like jitekuma-microsoft.azurecr.io
    private registry: string;

    // registry login server creds
    private username: string;
    private password: string;
    private email: string;
    private xMetaSourceClient: string;

    constructor(username: string, authenticationPassword: string, registry: string, email: string, xMetaSourceClient: string) {
        this.registry = registry;
        this.password = authenticationPassword;
        this.username = username;
        this.email = email;
        this.xMetaSourceClient = xMetaSourceClient;
    }

    public getUsername(): string {
        return this.username;
    }

    public getPassword(): string {
        return this.password;
    }

    public getLoginServerUrl(): string {
        return this.registry;
    }

    public getEmail(): string {
        return this.email;
    }

    public getDockerConfig(): string {
        const authenticationToken = this.getMaskedAuthenticationToken();
        var auths = util.format('{"auths": { "%s": {"auth": "%s", "email": "%s" } }, "HttpHeaders":{"X-Meta-Source-Client":"%s"} }', this.registry, authenticationToken, this.email, this.xMetaSourceClient);
        return auths;
    }

    public getDockerAuth(): string {
        const authenticationToken = this.getMaskedAuthenticationToken();
        let auth = util.format('{ "%s": {"auth": "%s", "email": "%s" } }', this.registry, authenticationToken, this.email);
        return auth;
    }

    // The encoded credentials are only registered for log masking. Publishing them as a
    // pipeline variable would make them available to every later step in the job.
    private getMaskedAuthenticationToken(): string {
        const authenticationToken = Buffer.from(this.username + ":" + this.password).toString('base64');
        tl.setSecret(authenticationToken);
        return authenticationToken;
    }
}

export async function getDockerRegistryEndpointAuthenticationToken(endpointId: string): Promise<RegistryServerAuthenticationToken> {
    var registryType = tl.getEndpointDataParameter(endpointId, "registrytype", true);
    let authToken: RegistryServerAuthenticationToken;

    if (registryType === "ACR") {
        const loginServer = tl.getEndpointAuthorizationParameter(endpointId, "loginServer", false).toLowerCase();
        let acrAuthenticationTokenProvider: ACRAuthenticationTokenProvider = new ACRAuthenticationTokenProvider(endpointId, loginServer);
        authToken = await acrAuthenticationTokenProvider.getToken();
    }
    else {
        authToken = new GenericAuthenticationTokenProvider(endpointId).getAuthenticationToken();
    }

    return authToken;
}