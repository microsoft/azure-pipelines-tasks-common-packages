import { runArgsSanitizerTelemetryTests, runArgsSanitizerTests } from './argsSanitizerTests';
import { runShellQuoteTests, runNeutralizeCommandSubstitutionTests, runShellSplitTests, runShellQuoteWorkflowTests } from './shellEscapingTests';
import { runDependencyTests } from './dependencyTests';

describe('codeanalysis-common suite', () => {
    describe('Args sanitizer tests', runArgsSanitizerTests);

    describe('Args sanitizer telemetry tests', runArgsSanitizerTelemetryTests);

    describe('shellQuote', runShellQuoteTests);

    describe('neutralizeCommandSubstitution', runNeutralizeCommandSubstitutionTests);

    describe('shellSplit', runShellSplitTests);

    describe('shellQuote command workflow', runShellQuoteWorkflowTests);

    describe('Dependency interactions', runDependencyTests);
});
