import util = require('util');

import tl = require('azure-pipelines-task-lib/task');

import msRestAzure = require('./azure-arm-common');
import azureServiceClient = require('./AzureServiceClient');
import azureServiceClientBase = require('./AzureServiceClientBase');
import webClient = require('./webClient');

export class GraphManagementClient extends azureServiceClient.ServiceClient {
    public servicePrincipals: ServicePrincipals;

    constructor(credentials: msRestAzure.ApplicationTokenCredentials, baseUri?: any, options?: any) {
        super(credentials, null);

        const useMSAL = credentials.getUseMSAL();
        tl.debug(`MSAL - Graph - GraphManagementClient - useMSAL = ${useMSAL}`);

        this.apiVersion = useMSAL ? '' : '1.6';
        this.acceptLanguage = 'en-US';
        this.generateClientRequestId = true;

        if (!options)
            options = {};

        if (baseUri) {
            this.baseUri = baseUri;
        } else {
            this.baseUri = credentials.activeDirectoryResourceId;
        }

        if (options.acceptLanguage) {
            this.acceptLanguage = options.acceptLanguage;
        }
        if (options.longRunningOperationRetryTimeout) {
            this.longRunningOperationRetryTimeout = options.longRunningOperationRetryTimeout;
        }
        if (options.generateClientRequestId) {
            this.generateClientRequestId = options.generateClientRequestId;
        }

        this.servicePrincipals = new ServicePrincipals(this);
    }

    //Since there is no subscriptionId so keeping the check here and empty.
    protected validateInputs(subscriptionId: string) {
    }
}

export class ServicePrincipals {
    private client: GraphManagementClient;

    constructor(graphClient: GraphManagementClient) {
        this.client = graphClient;
    }

    public async GetServicePrincipal(options): Promise<any> {
        var httpRequest = new webClient.WebRequest();
        httpRequest.method = 'GET';
        httpRequest.headers = this.client.setCustomHeaders(options);

        const clientCredentials = this.client.getCredentials();
        const useMSAL = clientCredentials.getUseMSAL();
        tl.debug(`MSAL - Graph - GetServicePrincipal - useMSAL = ${useMSAL}`);
        const requestUriFormat = (useMSAL ? "v1.0/" : "") + "{tenantId}/servicePrincipals";

        var filterQuery = util.format("appId eq '%s'", clientCredentials.getClientId());
        httpRequest.uri = this.client.getRequestUri(requestUriFormat,
            {
                '{tenantId}': clientCredentials.getTenantId()
            },
            ['$filter=' + encodeURIComponent(filterQuery)]
        );

        tl.debug(`MSAL - Graph - GetServicePrincipal - requestURL = ${httpRequest.uri}`);

        const response = await this.client.beginRequest(httpRequest);
        if (response.statusCode != 200) {
            throw azureServiceClientBase.ToError(response);
        }
        return response.body.value ? response.body.value[0] : null;
    }
}