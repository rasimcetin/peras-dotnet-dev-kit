/**
 * @module dotnetCli
 * @description Typed wrapper around the `dotnet` CLI.
 *
 * All other modules that need to invoke the .NET SDK should go through
 * this class so that:
 * - Output is consistently streamed to the extension's Output Channel.
 * - Cancellation tokens are respected.
 * - The configured `dotnet` path is used.
 */

import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';
import { ConfigManager } from '../config/configManager';

// ───────────────────────────────────────────────────
//  Public interfaces
// ───────────────────────────────────────────────────

/** A single diagnostic item extracted from MSBuild output. */
export interface DiagnosticItem {
    /** Absolute path to the source file. */
    file: string;
    /** 1-based line number. */
    line: number;
    /** 1-based column number. */
    column: number;
    /** `'error'` or `'warning'`. */
    severity: string;
    /** Compiler / analyser rule code, e.g. `CS0219`. */
    code: string;
    /** Human-readable message. */
    message: string;
}

/** Result of a `dotnet build` invocation. */
export interface BuildResult {
    /** Whether the build succeeded (exit-code 0 and no errors). */
    success: boolean;
    /** All errors emitted during the build. */
    errors: DiagnosticItem[];
    /** All warnings emitted during the build. */
    warnings: DiagnosticItem[];
    /** The raw standard output from the build process. */
    stdout: string;
    /** The raw standard error from the build process. */
    stderr: string;
}

/** Metadata for a single NuGet package reference. */
export interface PackageInfo {
    /** Package identifier. */
    name: string;
    /** Version string requested in the project file. */
    requested: string;
    /** Actually resolved version. */
    resolved: string;
    /** Latest available version (may be `undefined` offline). */
    latest?: string;
}

/** Metadata for a `dotnet new` template. */
export interface TemplateInfo {
    /** Full display name. */
    name: string;
    /** Short name used on the CLI (e.g. `console`, `webapi`). */
    shortName: string;
    /** Primary language. */
    language: string;
    /** Template type (project / item / solution). */
    type: string;
    /** Comma-separated tags. */
    tags: string;
}

/** Result of a single test case. */
export interface TestCaseResult {
    /** Fully qualified test name. */
    name: string;
    /** Outcome of the test. */
    outcome: 'Passed' | 'Failed' | 'Skipped';
    /** Elapsed time string. */
    duration: string;
    /** Error / assertion message (only when failed). */
    errorMessage?: string;
}

/** Aggregate result of a `dotnet test` run. */
export interface TestResult {
    /** Number of tests that passed. */
    passed: number;
    /** Number of tests that failed. */
    failed: number;
    /** Number of tests that were skipped. */
    skipped: number;
    /** Total number of tests. */
    total: number;
    /** Per-test results. */
    results: TestCaseResult[];
}

/** Raw result of an arbitrary `dotnet` invocation. */
export interface ExecResult {
    stdout: string;
    stderr: string;
    exitCode: number;
}

// ───────────────────────────────────────────────────
//  Regex for MSBuild diagnostic output
// ───────────────────────────────────────────────────

/**
 * Matches the standard MSBuild diagnostic format:
 *
 * ```
 * C:\src\Foo.cs(12,5): error CS0219: The variable 'x' is assigned …
 * ```
 */
const DIAGNOSTIC_REGEX =
    /^(.+)\((\d+),(\d+)\):\s+(error|warning)\s+(.+?):\s+(.+)$/;

// ───────────────────────────────────────────────────
//  DotnetCli class
// ───────────────────────────────────────────────────

/**
 * High-level, promise-based wrapper around the `dotnet` CLI.
 *
 * @example
 * ```ts
 * const cli = new DotnetCli(outputChannel);
 * const version = await cli.getVersion();
 * const result  = await cli.build('/path/to/project.csproj', 'Debug');
 * ```
 */
export class DotnetCli {
    private readonly outputChannel: vscode.OutputChannel;

    /**
     * @param outputChannel - The VS Code output channel used to stream
     *   all CLI output.
     */
    constructor(outputChannel: vscode.OutputChannel) {
        this.outputChannel = outputChannel;
    }

    // ──────────────────────────────────────────────
    //  Low-level execution helpers
    // ──────────────────────────────────────────────

    /**
     * Spawns the `dotnet` CLI with the given arguments.
     *
     * Output is streamed line-by-line to the extension's Output Channel.
     * If a {@link vscode.CancellationToken} is supplied the child process
     * is killed when cancellation is requested.
     *
     * @param args  - Arguments passed after `dotnet`.
     * @param cwd   - Working directory (defaults to first workspace folder).
     * @param token - Optional cancellation token.
     * @returns The combined stdout, stderr and exit code.
     */
    public exec(
        args: string[],
        cwd?: string,
        token?: vscode.CancellationToken,
    ): Promise<ExecResult> {
        return new Promise<ExecResult>((resolve, reject) => {
            const dotnetPath = ConfigManager.getDotnetPath();
            const workingDir =
                cwd ??
                vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
                process.cwd();

            this.outputChannel.appendLine(`> ${dotnetPath} ${args.join(' ')}`);

            const child = cp.spawn(dotnetPath, args, {
                cwd: workingDir,
                shell: false,
                env: { ...process.env },
            });

            let stdout = '';
            let stderr = '';

            child.stdout?.on('data', (data: Buffer) => {
                const text = data.toString();
                stdout += text;
                this.outputChannel.append(text);
            });

            child.stderr?.on('data', (data: Buffer) => {
                const text = data.toString();
                stderr += text;
                this.outputChannel.append(text);
            });

            // Respect cancellation tokens.
            const cancelListener = token?.onCancellationRequested(() => {
                child.kill('SIGTERM');
            });

            child.on('error', (err: Error) => {
                cancelListener?.dispose();
                reject(err);
            });

            child.on('close', (code: number | null) => {
                cancelListener?.dispose();
                resolve({ stdout, stderr, exitCode: code ?? 1 });
            });
        });
    }

    /**
     * Runs a quick `dotnet` query via `child_process.execFile`.
     *
     * Intended for short-lived, low-output commands such as
     * `--version` or `--list-sdks`.
     *
     * @param args - Arguments passed after `dotnet`.
     * @returns The combined stdout, stderr and exit code.
     */
    private execQuick(args: string[]): Promise<ExecResult> {
        return new Promise<ExecResult>((resolve, reject) => {
            const dotnetPath = ConfigManager.getDotnetPath();

            cp.execFile(dotnetPath, args, { timeout: 30_000 }, (error, stdout, stderr) => {
                if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
                    reject(error);
                    return;
                }

                resolve({
                    stdout: stdout ?? '',
                    stderr: stderr ?? '',
                    exitCode: error ? (error as any).code ?? 1 : 0,
                });
            });
        });
    }

    // ──────────────────────────────────────────────
    //  SDK introspection
    // ──────────────────────────────────────────────

    /**
     * Returns the currently active `dotnet` SDK version string.
     *
     * @example `'9.0.100'`
     */
    public async getVersion(): Promise<string> {
        const { stdout } = await this.execQuick(['--version']);
        return stdout.trim();
    }

    /**
     * Lists all installed .NET SDKs.
     *
     * @returns An array of version strings, e.g. `['8.0.100', '9.0.100']`.
     */
    public async getSdkVersions(): Promise<string[]> {
        const { stdout } = await this.execQuick(['--list-sdks']);
        return stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.length > 0);
    }

    /**
     * Lists all installed .NET runtimes.
     *
     * @returns An array of runtime descriptor strings.
     */
    public async getRuntimes(): Promise<string[]> {
        const { stdout } = await this.execQuick(['--list-runtimes']);
        return stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.length > 0);
    }

    /**
     * Checks whether the `dotnet` CLI is reachable.
     *
     * @returns `true` if `dotnet --version` succeeds.
     */
    public async isInstalled(): Promise<boolean> {
        try {
            await this.getVersion();
            return true;
        } catch {
            return false;
        }
    }

    // ──────────────────────────────────────────────
    //  Build / Clean / Restore / Publish / Format
    // ──────────────────────────────────────────────

    /**
     * Builds a project or solution.
     *
     * @param projectPath   - Path to the `.csproj` / `.sln` / `.slnx` file.
     * @param configuration - `'Debug'` or `'Release'`.
     * @param framework     - Optional target framework moniker (e.g. `net9.0`).
     * @returns A structured {@link BuildResult}.
     */
    public async build(
        projectPath: string,
        configuration: string,
        framework?: string,
    ): Promise<BuildResult> {
        const args = ['build', projectPath, '--configuration', configuration];
        if (framework) {
            args.push('--framework', framework);
        }

        const cwd = path.dirname(projectPath);
        const { stdout, stderr, exitCode } = await this.exec(args, cwd);

        const errors: DiagnosticItem[] = [];
        const warnings: DiagnosticItem[] = [];
        const output = stdout + '\n' + stderr;

        for (const line of output.split(/\r?\n/)) {
            const match = DIAGNOSTIC_REGEX.exec(line);
            if (match) {
                const item: DiagnosticItem = {
                    file: match[1],
                    line: parseInt(match[2], 10),
                    column: parseInt(match[3], 10),
                    severity: match[4],
                    code: match[5],
                    message: match[6],
                };
                if (item.severity === 'error') {
                    errors.push(item);
                } else {
                    warnings.push(item);
                }
            }
        }

        return { success: exitCode === 0 && errors.length === 0, errors, warnings, stdout, stderr };
    }

    /**
     * Runs a project in a VS Code integrated terminal.
     *
     * This purposely uses a terminal (not `exec`) so that the user can
     * interact with the running application (stdin, Ctrl+C, etc.).
     *
     * @param projectPath   - Path to the `.csproj` file.
     * @param configuration - Build configuration.
     * @param args          - Extra arguments forwarded to the application.
     */
    public async run(
        projectPath: string,
        configuration: string,
        args?: string[],
    ): Promise<void> {
        const dotnetPath = ConfigManager.getDotnetPath();
        const cmdArgs = ['run', '--project', projectPath, '--configuration', configuration];

        if (args && args.length > 0) {
            cmdArgs.push('--', ...args);
        }

        const terminal = vscode.window.createTerminal({
            name: `Peras: ${path.basename(projectPath, path.extname(projectPath))}`,
            cwd: path.dirname(projectPath),
        });
        terminal.show();
        terminal.sendText(`${this.quoteIfNeeded(dotnetPath)} ${cmdArgs.join(' ')}`);
    }

    /**
     * Runs all tests (or a filtered subset) in a project.
     *
     * @param projectPath - Path to the test `.csproj`.
     * @param filter      - Optional MSTest / xUnit / NUnit filter expression.
     * @returns A structured {@link TestResult}.
     */
    public async test(projectPath: string, filter?: string): Promise<TestResult> {
        const args = ['test', projectPath, '--verbosity', 'normal'];
        if (filter) {
            args.push('--filter', filter);
        }

        const cwd = path.dirname(projectPath);
        const { stdout } = await this.exec(args, cwd);

        return DotnetCli.parseTestOutput(stdout);
    }

    /**
     * Cleans build artifacts.
     *
     * @param projectPath - Path to the `.csproj` or `.sln`.
     */
    public async clean(projectPath: string): Promise<void> {
        await this.exec(['clean', projectPath], path.dirname(projectPath));
    }

    /**
     * Restores NuGet packages.
     *
     * @param projectPath - Path to the `.csproj` or `.sln`.
     */
    public async restore(projectPath: string): Promise<void> {
        await this.exec(['restore', projectPath], path.dirname(projectPath));
    }

    /**
     * Publishes a project.
     *
     * @param projectPath   - Path to the `.csproj`.
     * @param configuration - Build configuration.
     * @param output        - Optional output directory.
     */
    public async publish(
        projectPath: string,
        configuration: string,
        output?: string,
    ): Promise<void> {
        const args = ['publish', projectPath, '--configuration', configuration];
        if (output) {
            args.push('--output', output);
        }
        await this.exec(args, path.dirname(projectPath));
    }

    /**
     * Formats source code using `dotnet format`.
     *
     * @param projectPath - Path to the `.csproj` or `.sln`.
     */
    public async format(projectPath: string): Promise<void> {
        await this.exec(['format', projectPath], path.dirname(projectPath));
    }

    // ──────────────────────────────────────────────
    //  Project scaffolding
    // ──────────────────────────────────────────────

    /**
     * Creates a new project from a template.
     *
     * @param template  - Template short-name (e.g. `console`, `webapi`).
     * @param name      - Project name.
     * @param outputDir - Directory where the project will be created.
     * @param args      - Additional CLI arguments.
     */
    public async newProject(
        template: string,
        name: string,
        outputDir: string,
        args?: string[],
    ): Promise<void> {
        const cmdArgs = ['new', template, '--name', name, '--output', outputDir];
        if (args && args.length > 0) {
            cmdArgs.push(...args);
        }
        await this.exec(cmdArgs);
    }

    // ──────────────────────────────────────────────
    //  NuGet package management
    // ──────────────────────────────────────────────

    /**
     * Adds a NuGet package reference to a project.
     *
     * @param projectPath - Path to the `.csproj`.
     * @param packageName - NuGet package identifier.
     * @param version     - Optional version constraint.
     */
    public async addPackage(
        projectPath: string,
        packageName: string,
        version?: string,
    ): Promise<void> {
        const args = ['add', projectPath, 'package', packageName];
        if (version) {
            args.push('--version', version);
        }
        await this.exec(args, path.dirname(projectPath));
    }

    /**
     * Removes a NuGet package reference from a project.
     *
     * @param projectPath - Path to the `.csproj`.
     * @param packageName - NuGet package identifier.
     */
    public async removePackage(projectPath: string, packageName: string): Promise<void> {
        await this.exec(
            ['remove', projectPath, 'package', packageName],
            path.dirname(projectPath),
        );
    }

    /**
     * Lists all NuGet package references in a project.
     *
     * Parses the tabular output of `dotnet list package`.
     *
     * @param projectPath - Path to the `.csproj`.
     * @returns Array of {@link PackageInfo} objects.
     */
    public async listPackages(projectPath: string): Promise<PackageInfo[]> {
        const { stdout } = await this.exec(
            ['list', projectPath, 'package'],
            path.dirname(projectPath),
        );

        return DotnetCli.parsePackageList(stdout);
    }

    // ──────────────────────────────────────────────
    //  Project references
    // ──────────────────────────────────────────────

    /**
     * Adds a project-to-project reference.
     *
     * @param projectPath   - The project that will reference another.
     * @param referencePath - Path to the referenced `.csproj`.
     */
    public async addReference(projectPath: string, referencePath: string): Promise<void> {
        await this.exec(
            ['add', projectPath, 'reference', referencePath],
            path.dirname(projectPath),
        );
    }

    /**
     * Removes a project-to-project reference.
     *
     * @param projectPath   - The project that currently references another.
     * @param referencePath - Path to the referenced `.csproj`.
     */
    public async removeReference(projectPath: string, referencePath: string): Promise<void> {
        await this.exec(
            ['remove', projectPath, 'reference', referencePath],
            path.dirname(projectPath),
        );
    }

    // ──────────────────────────────────────────────
    //  Templates
    // ──────────────────────────────────────────────

    /**
     * Lists all available `dotnet new` templates.
     *
     * @returns Array of {@link TemplateInfo} objects.
     */
    public async listTemplates(): Promise<TemplateInfo[]> {
        const { stdout } = await this.execQuick([
            'new',
            'list',
            '--columns=name,shortname,language,type,tags',
        ]);

        return DotnetCli.parseTemplateList(stdout);
    }

    // ──────────────────────────────────────────────
    //  Output parsers (static, for testability)
    // ──────────────────────────────────────────────

    /**
     * Parses the tabular output of `dotnet list package`.
     *
     * Expected line format:
     * ```
     *    > PackageName          1.0.0       1.0.0
     * ```
     */
    public static parsePackageList(output: string): PackageInfo[] {
        const packages: PackageInfo[] = [];
        const lines = output.split(/\r?\n/);

        // The package regex matches:  > Name   Requested   Resolved
        const pkgRegex = /^\s*>\s+(\S+)\s+(\S+)\s+(\S+)\s*(\S+)?/;

        for (const line of lines) {
            const match = pkgRegex.exec(line);
            if (match) {
                packages.push({
                    name: match[1],
                    requested: match[2],
                    resolved: match[3],
                    latest: match[4] || undefined,
                });
            }
        }

        return packages;
    }

    /**
     * Parses the tabular output of `dotnet new list`.
     *
     * The first two lines are headers / separators; actual template rows
     * follow after that.
     */
    public static parseTemplateList(output: string): TemplateInfo[] {
        const templates: TemplateInfo[] = [];
        const lines = output.split(/\r?\n/);

        let dataStarted = false;

        for (const line of lines) {
            // Detect the separator line (e.g. "-----  ------  ------  ------  ------")
            if (/^-+\s+-+/.test(line.trim())) {
                dataStarted = true;
                continue;
            }
            if (!dataStarted) {
                continue;
            }

            const trimmed = line.trim();
            if (trimmed.length === 0) {
                continue;
            }

            // Split by two-or-more spaces (column separator in the table).
            const cols = trimmed.split(/\s{2,}/);
            if (cols.length >= 3) {
                templates.push({
                    name: cols[0] ?? '',
                    shortName: cols[1] ?? '',
                    language: cols[2] ?? '',
                    type: cols[3] ?? '',
                    tags: cols[4] ?? '',
                });
            }
        }

        return templates;
    }

    /**
     * Parses `dotnet test` console output into a structured
     * {@link TestResult}.
     *
     * Recognises lines such as:
     * ```
     *   Passed  MyNamespace.MyTest.ShouldWork [12 ms]
     *   Failed  MyNamespace.MyTest.ShouldFail [3 ms]
     *     Error Message:
     *       Assert.Equal() Failure
     *   Total tests: 5
     *      Passed: 3
     *      Failed: 1
     *     Skipped: 1
     * ```
     */
    public static parseTestOutput(output: string): TestResult {
        const results: TestCaseResult[] = [];
        const lines = output.split(/\r?\n/);

        let passed = 0;
        let failed = 0;
        let skipped = 0;
        let total = 0;

        // Regex for individual test lines
        const testLineRegex =
            /^\s*(Passed|Failed|Skipped)\s+(.+?)\s+\[(.+?)\]\s*$/;
        // Summary regexes
        const totalRegex = /Total tests:\s*(\d+)/i;
        const passedRegex = /Passed:\s*(\d+)/i;
        const failedRegex = /Failed:\s*(\d+)/i;
        const skippedRegex = /Skipped:\s*(\d+)/i;

        let lastFailedTest: TestCaseResult | undefined;
        let capturingError = false;
        let errorLines: string[] = [];

        for (const line of lines) {
            // Individual test result
            const testMatch = testLineRegex.exec(line);
            if (testMatch) {
                // Flush any previous error capture
                if (lastFailedTest && errorLines.length > 0) {
                    lastFailedTest.errorMessage = errorLines.join('\n').trim();
                    errorLines = [];
                }
                capturingError = false;

                const outcome = testMatch[1] as 'Passed' | 'Failed' | 'Skipped';
                const testCase: TestCaseResult = {
                    name: testMatch[2],
                    outcome,
                    duration: testMatch[3],
                };
                results.push(testCase);

                if (outcome === 'Failed') {
                    lastFailedTest = testCase;
                } else {
                    lastFailedTest = undefined;
                }
                continue;
            }

            // Error message section header
            if (/^\s*Error Message:/i.test(line)) {
                capturingError = true;
                errorLines = [];
                continue;
            }

            // Capture error content
            if (capturingError && lastFailedTest) {
                if (/^\s*Stack Trace:/i.test(line) || /^\s*(Passed|Failed|Skipped)\s+/i.test(line)) {
                    lastFailedTest.errorMessage = errorLines.join('\n').trim();
                    errorLines = [];
                    capturingError = false;
                } else {
                    errorLines.push(line);
                }
            }

            // Summary lines
            const tm = totalRegex.exec(line);
            if (tm) { total = parseInt(tm[1], 10); }
            const pm = passedRegex.exec(line);
            if (pm) { passed = parseInt(pm[1], 10); }
            const fm = failedRegex.exec(line);
            if (fm) { failed = parseInt(fm[1], 10); }
            const sm = skippedRegex.exec(line);
            if (sm) { skipped = parseInt(sm[1], 10); }
        }

        // Flush trailing error
        if (lastFailedTest && errorLines.length > 0) {
            lastFailedTest.errorMessage = errorLines.join('\n').trim();
        }

        // If the summary lines were not found, derive from results
        if (total === 0 && results.length > 0) {
            total = results.length;
            passed = results.filter((r) => r.outcome === 'Passed').length;
            failed = results.filter((r) => r.outcome === 'Failed').length;
            skipped = results.filter((r) => r.outcome === 'Skipped').length;
        }

        return { passed, failed, skipped, total, results };
    }

    // ──────────────────────────────────────────────
    //  Private helpers
    // ──────────────────────────────────────────────

    /**
     * Wraps a path in double-quotes if it contains spaces.
     */
    private quoteIfNeeded(value: string): string {
        if (value.includes(' ') && !value.startsWith('"')) {
            return `"${value}"`;
        }
        return value;
    }
}
