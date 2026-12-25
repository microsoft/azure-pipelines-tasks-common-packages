# Shared Npm packages

These packages are only meant for use by [in the box tasks](https://github.com/microsoft/azure-pipelines-tasks) - contributions will only be accepted for those purposes.

Publishing should happen automatically on CI builds, for any issues with this process please reach out to @tkasparek/@martinmrazik and/or the Azure Pipelines Platform team.

## Azure ARM REST 4.285.0

[`ApplicationTokenCredentials.getMSIAuthorizationToken`](common-npm-packages/azure-arm-rest/azure-arm-common.ts)
now returns a native `Promise<string>`. Callers using `await`, `.then()`, or
`.catch()` need no changes. Replace Q-specific methods such as `.fail()` and
`.done()` before upgrading.

## Utility-common bundled 7-Zip

[utility-common](common-npm-packages/utility-common) tries 7-Zip 26.04 first for
Windows archive creation, without a new feature flag. If its executable cannot
be located, it logs a warning and falls back to the legacy
selection: 25.01 when `Use7zV2501InUtilityCommonPackage` is enabled, otherwise
24.09. This fallback applies only to executable lookup failures, not runtime
archive-operation failures. Archive errors are propagated normally.

All three versions remain bundled at their respective paths. The older vulnerable
binaries remain available, so this fallback does not resolve package-wide
vulnerability scan findings and may execute a vulnerable version.
Non-Windows behavior is unchanged. Consuming tasks must update their package
dependency and be rebuilt and deployed to receive this change.

## Contributing

This project welcomes contributions and suggestions.  Most contributions require you to agree to a
Contributor License Agreement (CLA) declaring that you have the right to, and actually do, grant us
the rights to use your contribution. For details, visit https://cla.opensource.microsoft.com.

When you submit a pull request, a CLA bot will automatically determine whether you need to provide
a CLA and decorate the PR appropriately (e.g., status check, comment). Simply follow the instructions
provided by the bot. You will only need to do this once across all repos using our CLA.

This project has adopted the [Microsoft Open Source Code of Conduct](https://opensource.microsoft.com/codeofconduct/).
For more information see the [Code of Conduct FAQ](https://opensource.microsoft.com/codeofconduct/faq/) or
contact [opencode@microsoft.com](mailto:opencode@microsoft.com) with any additional questions or comments.

## Trademarks

This project may contain trademarks or logos for projects, products, or services. Authorized use of Microsoft 
trademarks or logos is subject to and must follow 
[Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks/usage/general).
Use of Microsoft trademarks or logos in modified versions of this project must not cause confusion or imply Microsoft sponsorship.
Any use of third-party trademarks or logos are subject to those third-party's policies.
