import { runDockerCommandSanitizationTests } from './dockerOutputSanitizationTests';
import { runContainerConnectionErrlineTests } from './containerConnectionErrlineTests';
import { runRealToolRunnerSanitizationTests } from './realToolRunnerSanitizationTests';
import { runContainerImageUtilsSanitizationTests } from './containerImageUtilsSanitizationTests';
import { runAcrRegistryHostValidationTests } from './acrRegistryHostValidationTests';
import { runAcrProviderHostValidationTests } from './acrProviderHostValidationTests';
import { runAcrAuthenticationCompatibilityTests } from './acrAuthenticationCompatibilityTests';
import { runBaseImageDetailsTests } from './baseImageDetailsTests';
import { runBaseImageNameTests } from './baseImageNameTests';
import { runContainerConnectionPathContainmentTests } from './containerConnectionPathContainmentTests';
import { runRegistryAuthenticationTokenTests } from './registryAuthenticationTokenTests';

describe('docker-common suite', () => {
    describe('Docker command output sanitization', runDockerCommandSanitizationTests);
    describe('ContainerConnection errline sanitization', runContainerConnectionErrlineTests);
    describe('Real ToolRunner output sanitization', runRealToolRunnerSanitizationTests);
    describe('containerimageutils execSync() sanitization', runContainerImageUtilsSanitizationTests);
    describe('ACR registry host validation', runAcrRegistryHostValidationTests);
    describe('ACR provider host validation', runAcrProviderHostValidationTests);
    describe('ACR authentication compatibility', runAcrAuthenticationCompatibilityTests);
    describe('Base image details behavior', runBaseImageDetailsTests);
    describe('Base image name Dockerfile parsing', runBaseImageNameTests);
    describe('ContainerConnection path containment', runContainerConnectionPathContainmentTests);
    describe('Registry authentication token handling', runRegistryAuthenticationTokenTests);
});
