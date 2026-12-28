import path = require('path');

import tl = require('azure-pipelines-task-lib/task');

import msRestAzure = require('./azure-arm-common');
import azureServiceClient = require('./AzureServiceClient');
import azureServiceClientBase = require('./AzureServiceClientBase');
import constants = require('./constants');
import webClient = require('./webClient');

tl.setResourcePath(path.join(__dirname, 'module.json'), true);

export class AzureMysqlManagementClient extends azureServiceClient.ServiceClient {
    public firewallRules: FirewallRules;
    public mysqlServers: MysqlServers;

    constructor(credentials: msRestAzure.ApplicationTokenCredentials, subscriptionId, baseUri?: any, options?: any) {
        super(credentials, subscriptionId);

        this.apiVersion = constants.mysqlApiVersion;
        this.acceptLanguage = 'en-US';
        this.generateClientRequestId = true;

        if (!options) options = {};

        if (baseUri) {
            this.baseUri = baseUri;
        }

        if (options.apiVersion) {
            this.apiVersion = options.apiVersion;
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

        this.firewallRules = new FirewallRules(this);
        this.mysqlServers = new MysqlServers(this);
    }
}

export class FirewallRules {
    private client: AzureMysqlManagementClient;

    constructor(client) {
        this.client = client;
    }

    /**
     * Create or update firewall rule for mysql server
     * @param resourceGroupName     resource group name of mysql server
     * @param serverName            mysql server name
     * @param firewallRuleName      rule name to be added or updated
     * @param parameters            optional parameter like start and end ip address
     * @param callback              response callback
     */
    public createOrUpdate(resourceGroupName: string, serverName: string, firewallRuleName: string, parameters, callback?:  azureServiceClientBase.ApiCallback) {
        var client = this.client;
        if (!callback) {
            throw new Error(tl.loc("CallbackCannotBeNull"));
        }

        // Validate
        try {
            this.client.isValidResourceGroupName(resourceGroupName);
            if(!this.client.isNameValid(serverName)){
                throw new Error(tl.loc("MysqlServerNameCannotBeEmpty"));
            }
            if(!this.client.isNameValid(firewallRuleName)){
                throw new Error(tl.loc("FirewallRuleNameCannotBeNull"));
            }
        }
        catch (error) {
            return callback(error);
        }

        var httpRequest = new webClient.WebRequest();
        httpRequest.method = 'PUT';
        httpRequest.headers = {};
        httpRequest.uri = this.client.getRequestUri(
            '//subscriptions/{subscriptionId}/resourceGroups/{resourceGroupName}/providers/Microsoft.DBforMySQL/servers/{serverName}/firewallRules/{firewallRuleName}',
            {
                '{resourceGroupName}': resourceGroupName,
                '{serverName}': serverName,
                '{firewallRuleName}': firewallRuleName
            });

        if (parameters !== null && parameters !== undefined) {
            httpRequest.body = JSON.stringify(parameters);
        }

        this.client.beginRequest(httpRequest).then(async (response) => {
            var statusCode = response.statusCode;
            tl.debug("Response for add firewall rule " +statusCode);
            if (statusCode != 200 && statusCode != 201 && statusCode != 202) {
                throw new azureServiceClientBase.ApiResult(azureServiceClientBase.ToError(response));
            }
            if (statusCode === 202) {
                const result = await this._recursiveGetCall(resourceGroupName, serverName, firewallRuleName, 5, 0);
                return new azureServiceClientBase.ApiResult(null, result);
            }
            return new azureServiceClientBase.ApiResult(null, response.body);
        }).then((apiResult: azureServiceClientBase.ApiResult) => callback(apiResult.error, apiResult.result),
            (error) => callback(error));
    }

    /**
     * Delete firewall rule of mysql server
     * @param resourceGroupName     resource group name of mysql server
     * @param serverName            mysql server name
     * @param firewallRuleName      firewall rule name to be deleted
     * @param callback              response callback
     */
    public delete(resourceGroupName: string, serverName: string, firewallRuleName: string, callback?:  azureServiceClientBase.ApiCallback) {
        var client = this.client;
        if (!callback) {
            throw new Error(tl.loc("CallbackCannotBeNull"));
        }

        // Validate
        try {
            this.client.isValidResourceGroupName(resourceGroupName);
            if(!this.client.isNameValid(serverName)){
                throw new Error(tl.loc("MysqlServerNameCannotBeEmpty"));
            }
            if(!this.client.isNameValid(firewallRuleName)){
                throw new Error(tl.loc("FirewallRuleNameCannotBeNull"));
            }
        }
        catch (error) {
            return callback(error);
        }

        var httpRequest = new webClient.WebRequest();
        httpRequest.method = 'DELETE';
        httpRequest.headers = {};
        httpRequest.uri = this.client.getRequestUri(
            '//subscriptions/{subscriptionId}/resourceGroups/{resourceGroupName}/providers/Microsoft.DBforMySQL/servers/{serverName}/firewallRules/{firewallRuleName}',
            {
                '{resourceGroupName}': resourceGroupName,
                '{serverName}': serverName,
                '{firewallRuleName}': firewallRuleName
            });

        this.client.beginRequest(httpRequest).then((response) => {
            var statusCode = response.statusCode;
            tl.debug("Response for delete firewall rule " +statusCode);
            if (statusCode != 200 && statusCode != 202 && statusCode !=204) {
                throw new azureServiceClientBase.ApiResult(azureServiceClientBase.ToError(response));
            }
            return new azureServiceClientBase.ApiResult(null, response.body);
        }).then((apiResult: azureServiceClientBase.ApiResult) => callback(apiResult.error, apiResult.result),
            (error) => callback(error));
    }

    /**
     * Get firewall rule of mysql server
     * @param resourceGroupName     resource group name of mysql server
     * @param serverName            mysql server name
     * @param firewallRuleName      firewall rule name to be deleted
     * @param callback              response callback
     */
    public get(resourceGroupName: string, serverName: string, firewallRuleName: string, callback?:  azureServiceClientBase.ApiCallback) {
        var client = this.client;
        if (!callback) {
            throw new Error(tl.loc("CallbackCannotBeNull"));
        }

        // Validate
        try {
            this.client.isValidResourceGroupName(resourceGroupName);
            if(!this.client.isNameValid(serverName)){
                throw new Error(tl.loc("MysqlServerNameCannotBeEmpty"));
            }
            if(!this.client.isNameValid(firewallRuleName)){
                throw new Error(tl.loc("FirewallRuleNameCannotBeNull"));
            }
        }
        catch (error) {
            return callback(error);
        }

        var httpRequest = new webClient.WebRequest();
        httpRequest.method = 'GET';
        httpRequest.headers = {};
        httpRequest.uri = this.client.getRequestUri(
            '//subscriptions/{subscriptionId}/resourceGroups/{resourceGroupName}/providers/Microsoft.DBforMySQL/servers/{serverName}/firewallRules/{firewallRuleName}',
            {
                '{resourceGroupName}': resourceGroupName,
                '{serverName}': serverName,
                '{firewallRuleName}': firewallRuleName
            });
        tl.debug("Calling get firewall ");
        this.client.beginRequest(httpRequest).then((response) => {
            tl.debug("Response for get firewall rule " + JSON.stringify(response));
            if (response.statusCode === 200) {
                return new azureServiceClientBase.ApiResult(null, response);
            }
            throw new azureServiceClientBase.ApiResult(azureServiceClientBase.ToError(response));
        }).then((apiResult: azureServiceClientBase.ApiResult) => callback(apiResult.error, apiResult.result),
            (error) => callback(error));
    }


    /**
     * Retry get call to check firewall rule has added or not
     * @param resourceGroupName     resource group name of mysql server
     * @param serverName            mysql server name
     * @param firewallRuleName      firewall rule name to be deleted
     * @param retryOption           no of time to retry
     */
    private async _recursiveGetCall(resourceGroupName: string, serverName: string, firewallRuleName: string, retryOption: number, timeToWait: number): Promise<azureServiceClientBase.ApiResult> {
        const waitedTime = 2000 + timeToWait * 2;
        await new Promise(resolve => setTimeout(resolve, waitedTime));
        return new Promise((resolve, reject) => {
            this.get(resourceGroupName, serverName, firewallRuleName, (error, result) => {
                if (!error) {
                    resolve(new azureServiceClientBase.ApiResult(null, result));
                } else if (retryOption > 0) {
                    resolve(this._recursiveGetCall(resourceGroupName, serverName, firewallRuleName, retryOption - 1, waitedTime));
                } else {
                    reject(new Error(tl.loc("NotAbleToCreateFirewallRule", error)));
                }
            });
        });
    }

}

export class  MysqlServers {
    private client: AzureMysqlManagementClient;

    constructor(client) {
        this.client = client;
    }

    /**
     * Get all the mysql server belongs to one subscription
     * @param callback  Response callback
     */
    public list(callback?: azureServiceClientBase.ApiCallback): void {
        if (!callback) {
            throw new Error(tl.loc("CallbackCannotBeNull"));
        }

        // Create HTTP transport objects
        var httpRequest = new webClient.WebRequest();
        httpRequest.method = 'GET';
        httpRequest.headers = {};
        httpRequest.uri = this.client.getRequestUri(
            '//subscriptions/{subscriptionId}/providers/Microsoft.DBforMySQL/servers',
            {
            }
        );
        // Set body to be null
        httpRequest.body = null;

        //send request
        var result = [];
        this.client.beginRequest(httpRequest).then(async (response: webClient.WebResponse) => {
            if (response.statusCode == 200) {
                if (response.body.value) {
                    result = result.concat(response.body.value);
                }

                if (response.body.nextLink) {
                    var nextResult = await this.client.accumulateResultFromPagedResult(response.body.nextLink);
                    if (nextResult.error) {
                        return new azureServiceClientBase.ApiResult(nextResult.error);
                    }
                    result.concat(nextResult.result);
                }

                return new azureServiceClientBase.ApiResult(null, result);
            }
            else {
                return new azureServiceClientBase.ApiResult(azureServiceClientBase.ToError(response));
            }
        }).then((apiResult: azureServiceClientBase.ApiResult) => callback(apiResult.error, apiResult.result),
            (error) => callback(error));
    }
}
