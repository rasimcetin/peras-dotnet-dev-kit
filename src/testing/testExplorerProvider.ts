import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { DotnetCli } from '../projectManager/dotnetCli';
import { ProjectParser } from '../solutionExplorer/projectParser';
import { CoverageVisualizer } from './coverageVisualizer';

export class TestExplorerProvider implements vscode.Disposable {
    private readonly testController: vscode.TestController;
    private readonly disposables: vscode.Disposable[] = [];
    private readonly projectTestItems: Map<string, vscode.TestItem> = new Map();
    private readonly testIdToItemMap: Map<string, vscode.TestItem> = new Map();
    private readonly coverageVisualizer: CoverageVisualizer;

    constructor(private readonly dotnetCli: DotnetCli) {
        this.coverageVisualizer = new CoverageVisualizer();
        this.testController = vscode.tests.createTestController('peras-dotnet-tests', '.NET Offline Tests');
        this.disposables.push(this.testController);

        // Define run profiles
        this.testController.createRunProfile(
            'Run',
            vscode.TestRunProfileKind.Run,
            (request, token) => this.runTests(request, token),
            true
        );

        this.testController.createRunProfile(
            'Debug',
            vscode.TestRunProfileKind.Debug,
            (request, token) => this.debugTests(request, token),
            false
        );

        // Test controller refresh handler
        this.testController.refreshHandler = async (token) => {
            await this.discoverTests(token);
        };
    }

    /**
     * Initializes the provider and performs initial discovery.
     */
    public async initialize(): Promise<void> {
        await this.discoverTests();
    }

    /**
     * Scans the workspace for test projects and runs `dotnet test --list-tests` to populate the Test Explorer.
     */
    public async discoverTests(token?: vscode.CancellationToken): Promise<void> {
        this.testController.items.replace([]);
        this.projectTestItems.clear();
        this.testIdToItemMap.clear();

        // 1. Find all .csproj files
        const csprojFiles = await vscode.workspace.findFiles('**/*.csproj', '**/bin/**,**/obj/**,**/node_modules/**');

        for (const file of csprojFiles) {
            if (token?.isCancellationRequested) {
                return;
            }

            try {
                // Parse csproj to check if it contains test references
                const projData = await ProjectParser.parse(file.fsPath);
                if (this.isTestProject(projData)) {
                    const projName = path.basename(file.fsPath, '.csproj');
                    
                    // Create Project level test item
                    const projTestItem = this.testController.createTestItem(file.fsPath, projName, file);
                    projTestItem.canResolveChildren = true;
                    
                    this.testController.items.add(projTestItem);
                    this.projectTestItems.set(file.fsPath, projTestItem);

                    // Discover actual tests inside project
                    await this.discoverProjectTests(file.fsPath, projTestItem, token);
                }
            } catch (err) {
                // Ignore parse errors to remain resilient
            }
        }
    }

    /**
     * Discovers test cases inside a specific test project using `dotnet test --list-tests`.
     */
    private async discoverProjectTests(
        csprojPath: string,
        parentItem: vscode.TestItem,
        token?: vscode.CancellationToken
    ): Promise<void> {
        try {
            // Run dotnet test --list-tests
            const result = await this.dotnetCli.exec(['test', csprojPath, '--list-tests'], path.dirname(csprojPath), token);
            if (result.exitCode !== 0) {
                return;
            }

            const lines = result.stdout.split(/\r?\n/);
            const testNames: string[] = [];

            let listStarted = false;
            for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed.toLowerCase().includes('the following tests are available:')) {
                    listStarted = true;
                    continue;
                }
                if (listStarted && trimmed.length > 0) {
                    testNames.push(trimmed);
                }
            }

            // Organize tests into hierarchical structure: Class -> Method
            const classGroups: Map<string, string[]> = new Map();

            for (const test of testNames) {
                const parts = test.split('.');
                if (parts.length > 1) {
                    const methodName = parts.pop()!;
                    const className = parts.join('.');
                    if (!classGroups.has(className)) {
                        classGroups.set(className, []);
                    }
                    classGroups.get(className)!.push(methodName);
                } else {
                    // Fallback if no namespace/class hierarchy
                    if (!classGroups.has('Default')) {
                        classGroups.set('Default', []);
                    }
                    classGroups.get('Default')!.push(test);
                }
            }

            // Build test items
            for (const [className, methods] of classGroups.entries()) {
                const classItem = this.testController.createTestItem(`${csprojPath}::${className}`, className);
                parentItem.children.add(classItem);

                for (const method of methods) {
                    const fullId = `${csprojPath}::${className}.${method}`;
                    const methodItem = this.testController.createTestItem(fullId, method);
                    classItem.children.add(methodItem);
                    this.testIdToItemMap.set(`${className}.${method}`, methodItem);
                }
            }
        } catch {
            // Suppress discovery errors
        }
    }

    /**
     * Runs tests matching the request using `dotnet test --filter`.
     */
    private async runTests(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
        const run = this.testController.createTestRun(request);
        const queue: vscode.TestItem[] = [];

        // 1. Build list of tests to run
        if (request.include) {
            request.include.forEach(test => queue.push(test));
        } else {
            // Run all
            this.testController.items.forEach(test => queue.push(test));
        }

        // Group tests by project file (.csproj)
        const projectGroups: Map<string, vscode.TestItem[]> = new Map();
        queue.forEach(item => {
            const csprojPath = this.getProjectPathFromTestItem(item);
            if (csprojPath) {
                if (!projectGroups.has(csprojPath)) {
                    projectGroups.set(csprojPath, []);
                }
                projectGroups.get(csprojPath)!.push(item);
            }
        });

        // 2. Execute tests per project
        for (const [csprojPath, items] of projectGroups.entries()) {
            if (token.isCancellationRequested) {
                break;
            }

            // Set items to Enqueued
            items.forEach(item => {
                this.markEnqueued(item, run);
            });

            try {
                const args = ['test', csprojPath];
                
                // Add filters if running specific tests (not project-level)
                const filters: string[] = [];
                items.forEach(item => {
                    // If it is a leaf (method level), we filter by name
                    if (item.id.includes('::') && item.id.split('::')[1].includes('.')) {
                        const fullName = item.id.split('::')[1];
                        filters.push(`FullyQualifiedName=${fullName}`);
                    }
                });

                if (filters.length > 0) {
                    args.push('--filter', filters.join('|'));
                }

                // Add coverage collector
                args.push('--collect:"XPlat Code Coverage"');

                // Mark items as Started
                items.forEach(item => this.markStarted(item, run));

                // Execute dotnet test
                const result = await this.dotnetCli.exec(args, path.dirname(csprojPath), token);

                // Parse outcome
                this.parseTestOutcome(result.stdout, run, items);

                // Visualize coverage
                await this.coverageVisualizer.visualize(csprojPath);

            } catch (err: any) {
                items.forEach(item => {
                    run.failed(item, new vscode.TestMessage(err.message || 'Test execution failed.'));
                });
            }
        }

        run.end();
    }

    /**
     * Debug profile stub - runs tests with console output.
     */
    private async debugTests(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
        vscode.window.showInformationMessage('Debugging unit tests... Running tests in diagnostic mode.');
        await this.runTests(request, token);
    }

    /**
     * Mark a test item and all its children as enqueued.
     */
    private markEnqueued(item: vscode.TestItem, run: vscode.TestRun) {
        run.enqueued(item);
        item.children.forEach(child => this.markEnqueued(child, run));
    }

    /**
     * Mark a test item and all its children as started.
     */
    private markStarted(item: vscode.TestItem, run: vscode.TestRun) {
        run.started(item);
        item.children.forEach(child => this.markStarted(child, run));
    }

    /**
     * Helper to retrieve the project filepath associated with a test node.
     */
    private getProjectPathFromTestItem(item: vscode.TestItem): string | undefined {
        if (item.uri && item.uri.fsPath.endsWith('.csproj')) {
            return item.uri.fsPath;
        }
        if (item.id.includes('::')) {
            return item.id.split('::')[0];
        }
        if (item.parent) {
            return this.getProjectPathFromTestItem(item.parent);
        }
        return undefined;
    }

    /**
     * Parses standard CLI `dotnet test` output to report individual outcomes.
     */
    private parseTestOutcome(stdout: string, run: vscode.TestRun, runScopeItems: vscode.TestItem[]) {
        const lines = stdout.split(/\r?\n/);
        
        // Match line: Passed  Namespace.Class.Method [15ms]
        // Match line: Failed  Namespace.Class.Method [50ms]
        // Match line: Skipped Namespace.Class.Method
        const testOutcomeRegex = /^\s*(Passed|Failed|Skipped)\s+(\S+)(?:\s+\[([^\]]+)\])?/;

        let parsedCount = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const match = testOutcomeRegex.exec(line);

            if (match) {
                const outcome = match[1];
                const testFullName = match[2];
                const durationStr = match[3] || '0ms';
                
                // Parse duration
                let duration = 0;
                if (durationStr.endsWith('ms')) {
                    duration = parseFloat(durationStr.slice(0, -2));
                } else if (durationStr.endsWith('s')) {
                    duration = parseFloat(durationStr.slice(0, -1)) * 1000;
                }

                // Resolve test item from map
                const testItem = this.testIdToItemMap.get(testFullName);
                if (testItem) {
                    parsedCount++;
                    if (outcome === 'Passed') {
                        run.passed(testItem, duration);
                    } else if (outcome === 'Skipped') {
                        run.skipped(testItem);
                    } else if (outcome === 'Failed') {
                        // Look ahead for error message
                        let errMsg = 'Test failed.';
                        for (let j = i + 1; j < Math.min(i + 20, lines.length); j++) {
                            if (lines[j].trim().startsWith('Error Message:')) {
                                errMsg = lines[j].trim();
                            }
                            if (lines[j].trim().startsWith('Stack Trace:')) {
                                errMsg += '\n' + lines[j].trim();
                                break;
                            }
                        }
                        run.failed(testItem, new vscode.TestMessage(errMsg), duration);
                    }
                }
            }
        }

        // If parsing failed or was incomplete, default the entire scope based on overall outcome
        if (parsedCount === 0) {
            const success = stdout.includes('Passed!') && !stdout.includes('Failed:');
            runScopeItems.forEach(item => {
                this.defaultOutcomeRecursive(item, success, run);
            });
        }
    }

    private defaultOutcomeRecursive(item: vscode.TestItem, success: boolean, run: vscode.TestRun) {
        if (item.children.size > 0) {
            item.children.forEach(child => this.defaultOutcomeRecursive(child, success, run));
        } else {
            if (success) {
                run.passed(item);
            } else {
                run.failed(item, new vscode.TestMessage('Test failed or skipped during suite run. Check terminal.'));
            }
        }
    }

    /**
     * Determines whether a project contains unit tests by checking its dependencies.
     */
    private isTestProject(projectData: any): boolean {
        if (!projectData || !projectData.packageReferences) {
            return false;
        }
        const testFrameworks = ['xunit', 'nunit', 'mstest', 'microsoft.net.test.sdk'];
        return projectData.packageReferences.some((ref: any) => 
            testFrameworks.some(fw => ref.name.toLowerCase().includes(fw))
        );
    }

    public dispose(): void {
        this.disposables.forEach(d => d.dispose());
    }
}
