/**
 * @fileoverview Debug configuration provider for .NET projects.
 *
 * Generates and resolves debug configurations for different .NET project types:
 * Console, Web API, Blazor, MAUI, and WPF. Auto-detects the project type from
 * .csproj content and generates appropriate launch configurations.
 *
 * Delegates to the `coreclr` debug type when the C# extension is installed,
 * or uses the extension's own `peras-coreclr` type.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { XMLParser } from 'fast-xml-parser';

/**
 * Supported .NET project types for debug configuration generation.
 */
type DotnetProjectType = 'console' | 'webapi' | 'blazor' | 'maui' | 'wpf' | 'unknown';

/**
 * Provides debug configurations for .NET projects in the workspace.
 *
 * Implements the VS Code DebugConfigurationProvider interface to:
 * - Auto-generate debug configurations for discovered projects
 * - Validate and resolve user-provided debug configurations
 * - Detect project types and apply appropriate settings
 *
 * @example
 * ```typescript
 * const provider = new DotnetDebugConfigProvider();
 * context.subscriptions.push(
 *     vscode.debug.registerDebugConfigurationProvider('peras-coreclr', provider)
 * );
 * ```
 */
export class DotnetDebugConfigProvider implements vscode.DebugConfigurationProvider {
    private readonly xmlParser: XMLParser;

    constructor() {
        this.xmlParser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
        });
    }

    /**
     * Generates initial debug configurations for all .NET projects discovered
     * in the given workspace folder.
     *
     * Called when the user creates a new launch.json or clicks "Add Configuration".
     *
     * @param folder - The workspace folder to generate configurations for.
     * @returns Array of debug configurations for each discovered project.
     */
    public async provideDebugConfigurations(
        folder: vscode.WorkspaceFolder | undefined
    ): Promise<vscode.DebugConfiguration[]> {
        const configs: vscode.DebugConfiguration[] = [];

        if (!folder) {
            return configs;
        }

        // Discover all .csproj files in the workspace
        const projectFiles = await vscode.workspace.findFiles(
            new vscode.RelativePattern(folder, '**/*.csproj'),
            '**/node_modules/**'
        );

        const debugType = this.getDebugType();

        for (const projectUri of projectFiles) {
            const projectPath = projectUri.fsPath;
            const projectName = path.basename(projectPath, '.csproj');
            const projectType = await this.detectProjectType(projectPath);
            const relativeProjectDir = path.relative(folder.uri.fsPath, path.dirname(projectPath));
            const targetFramework = await this.detectTargetFramework(projectPath);

            // Generate a launch configuration based on the project type
            const launchConfig = this.createLaunchConfig(
                projectName,
                projectPath,
                projectType,
                relativeProjectDir,
                targetFramework,
                debugType,
                folder
            );

            configs.push(launchConfig);

            // Also generate an attach configuration for non-MAUI projects
            if (projectType !== 'maui') {
                configs.push(this.createAttachConfig(projectName, debugType));
            }
        }

        // If no projects found, provide a generic template
        if (configs.length === 0) {
            configs.push({
                name: '.NET Core Launch (console)',
                type: debugType,
                request: 'launch',
                preLaunchTask: 'peras-dotnet: build',
                program: '${workspaceFolder}/bin/Debug/net8.0/${workspaceFolderBasename}.dll',
                args: [],
                cwd: '${workspaceFolder}',
                console: 'integratedTerminal',
                stopAtEntry: false,
            });
        }

        return configs;
    }

    /**
     * Resolves a debug configuration before a debug session starts.
     *
     * Validates the configuration and fills in missing fields with sensible
     * defaults. If no program is specified, attempts to auto-detect it.
     *
     * @param folder - The workspace folder.
     * @param config - The debug configuration to resolve.
     * @returns The resolved debug configuration, or `undefined` to abort.
     */
    public async resolveDebugConfiguration(
        folder: vscode.WorkspaceFolder | undefined,
        config: vscode.DebugConfiguration
    ): Promise<vscode.DebugConfiguration | undefined> {
        // If config is empty (user pressed F5 without launch.json), provide defaults
        if (!config.type && !config.request && !config.name) {
            const projectFiles = folder
                ? await vscode.workspace.findFiles(
                      new vscode.RelativePattern(folder, '**/*.csproj'),
                      '**/node_modules/**',
                      1
                  )
                : [];

            if (projectFiles.length === 0) {
                vscode.window.showErrorMessage(
                    'No .NET project found in this workspace. Create a project first.'
                );
                return undefined;
            }

            const projectPath = projectFiles[0].fsPath;
            const projectName = path.basename(projectPath, '.csproj');
            const projectType = await this.detectProjectType(projectPath);
            const targetFramework = await this.detectTargetFramework(projectPath);
            const debugType = this.getDebugType();
            const relativeProjectDir = folder
                ? path.relative(folder.uri.fsPath, path.dirname(projectPath))
                : '';

            return this.createLaunchConfig(
                projectName,
                projectPath,
                projectType,
                relativeProjectDir,
                targetFramework,
                debugType,
                folder
            );
        }

        // Ensure required fields are present
        if (!config.request) {
            config.request = 'launch';
        }

        if (!config.type) {
            config.type = this.getDebugType();
        }

        // Ensure preLaunchTask is set for launch requests
        if (config.request === 'launch' && !config.preLaunchTask) {
            config.preLaunchTask = 'peras-dotnet: build';
        }

        // Ensure cwd is set
        if (config.request === 'launch' && !config.cwd) {
            config.cwd = folder?.uri.fsPath ?? '${workspaceFolder}';
        }

        return config;
    }

    /**
     * Final resolution step after variable substitution.
     *
     * Validates that the program path exists (for launch configurations)
     * and provides a helpful error if the project hasn't been built yet.
     *
     * @param folder - The workspace folder.
     * @param config - The debug configuration with variables already substituted.
     * @returns The validated configuration, or `undefined` to abort.
     */
    public async resolveDebugConfigurationWithSubstitutedVariables(
        folder: vscode.WorkspaceFolder | undefined,
        config: vscode.DebugConfiguration
    ): Promise<vscode.DebugConfiguration | undefined> {
        if (config.request === 'launch' && config.program) {
            const programPath = config.program as string;

            // Check if the DLL exists — if not, the project may not have been built
            if (!fs.existsSync(programPath)) {
                const buildFirst = await vscode.window.showWarningMessage(
                    `Program "${path.basename(programPath)}" not found. The project may not have been built yet.`,
                    'Build and Retry',
                    'Cancel'
                );

                if (buildFirst === 'Build and Retry') {
                    // Execute the build task and then retry
                    await vscode.commands.executeCommand('peras.build');
                    // Re-check after build
                    if (!fs.existsSync(programPath)) {
                        vscode.window.showErrorMessage(
                            `Build completed but "${path.basename(programPath)}" was not found. Check build output for errors.`
                        );
                        return undefined;
                    }
                } else {
                    return undefined;
                }
            }
        }

        return config;
    }

    // ---------------------------------------------------------------------------
    // Configuration generators
    // ---------------------------------------------------------------------------

    /**
     * Creates a launch debug configuration appropriate for the given project type.
     */
    private createLaunchConfig(
        projectName: string,
        projectPath: string,
        projectType: DotnetProjectType,
        relativeProjectDir: string,
        targetFramework: string,
        debugType: string,
        folder: vscode.WorkspaceFolder | undefined
    ): vscode.DebugConfiguration {
        const cwdBase = relativeProjectDir
            ? `\${workspaceFolder}/${relativeProjectDir.replace(/\\/g, '/')}`
            : '${workspaceFolder}';
        const programPath = `${cwdBase}/bin/Debug/${targetFramework}/${projectName}.dll`;

        switch (projectType) {
            case 'webapi':
                return this.createWebApiLaunchConfig(projectName, programPath, cwdBase, debugType, projectPath);

            case 'blazor':
                return this.createBlazorLaunchConfig(projectName, programPath, cwdBase, debugType, projectPath);

            case 'maui':
                return this.createMauiLaunchConfig(projectName, programPath, cwdBase, debugType, projectPath);

            case 'wpf':
                return this.createWpfLaunchConfig(projectName, programPath, cwdBase, debugType, projectPath);

            case 'console':
            default:
                return this.createConsoleLaunchConfig(projectName, programPath, cwdBase, debugType, projectPath);
        }
    }

    /**
     * Creates a launch configuration for a .NET Console application.
     */
    private createConsoleLaunchConfig(
        projectName: string,
        programPath: string,
        cwd: string,
        debugType: string,
        projectPath: string
    ): vscode.DebugConfiguration {
        return {
            name: `Launch: ${projectName} (Console)`,
            type: debugType,
            request: 'launch',
            preLaunchTask: `peras-dotnet: build ${projectName}`,
            program: programPath,
            args: [],
            cwd,
            console: 'integratedTerminal',
            stopAtEntry: false,
            __projectPath: projectPath,
        };
    }

    /**
     * Creates a launch configuration for a .NET Web API application.
     * Includes ASPNETCORE_ENVIRONMENT and serverReadyAction for auto-opening the browser.
     */
    private createWebApiLaunchConfig(
        projectName: string,
        programPath: string,
        cwd: string,
        debugType: string,
        projectPath: string
    ): vscode.DebugConfiguration {
        return {
            name: `Launch: ${projectName} (Web API)`,
            type: debugType,
            request: 'launch',
            preLaunchTask: `peras-dotnet: build ${projectName}`,
            program: programPath,
            args: [],
            cwd,
            stopAtEntry: false,
            env: {
                ASPNETCORE_ENVIRONMENT: 'Development',
                ASPNETCORE_URLS: 'https://localhost:5001;http://localhost:5000',
            },
            serverReadyAction: {
                action: 'openExternally',
                pattern: '\\bNow listening on:\\s+(https?://\\S+)',
            },
            __projectPath: projectPath,
        };
    }

    /**
     * Creates a launch configuration for a Blazor application.
     * Supports both Blazor Server and Blazor WebAssembly projects.
     */
    private createBlazorLaunchConfig(
        projectName: string,
        programPath: string,
        cwd: string,
        debugType: string,
        projectPath: string
    ): vscode.DebugConfiguration {
        return {
            name: `Launch: ${projectName} (Blazor)`,
            type: debugType,
            request: 'launch',
            preLaunchTask: `peras-dotnet: build ${projectName}`,
            program: programPath,
            args: [],
            cwd,
            stopAtEntry: false,
            env: {
                ASPNETCORE_ENVIRONMENT: 'Development',
            },
            serverReadyAction: {
                action: 'openExternally',
                pattern: '\\bNow listening on:\\s+(https?://\\S+)',
            },
            __projectPath: projectPath,
        };
    }

    /**
     * Creates a launch configuration for a .NET MAUI application.
     * Uses device/emulator targeting and MAUI-specific arguments.
     */
    private createMauiLaunchConfig(
        projectName: string,
        programPath: string,
        cwd: string,
        debugType: string,
        projectPath: string
    ): vscode.DebugConfiguration {
        return {
            name: `Launch: ${projectName} (MAUI)`,
            type: debugType,
            request: 'launch',
            preLaunchTask: `peras-dotnet: build ${projectName}`,
            program: programPath,
            args: [],
            cwd,
            stopAtEntry: false,
            env: {},
            // MAUI-specific: the user may need to select a target device/framework
            // The actual MAUI debugger integration depends on the platform SDK
            __projectPath: projectPath,
            __projectType: 'maui',
        };
    }

    /**
     * Creates a launch configuration for a WPF desktop application.
     * Configured for Windows desktop execution.
     */
    private createWpfLaunchConfig(
        projectName: string,
        programPath: string,
        cwd: string,
        debugType: string,
        projectPath: string
    ): vscode.DebugConfiguration {
        // WPF outputs an .exe on Windows, so adjust the program path
        const exePath = programPath.replace(/\.dll$/, '.exe');

        return {
            name: `Launch: ${projectName} (WPF)`,
            type: debugType,
            request: 'launch',
            preLaunchTask: `peras-dotnet: build ${projectName}`,
            program: exePath,
            args: [],
            cwd,
            console: 'internalConsole',
            stopAtEntry: false,
            env: {},
            __projectPath: projectPath,
            __projectType: 'wpf',
        };
    }

    /**
     * Creates an attach-to-process debug configuration.
     */
    private createAttachConfig(
        projectName: string,
        debugType: string
    ): vscode.DebugConfiguration {
        return {
            name: `Attach: ${projectName}`,
            type: debugType,
            request: 'attach',
            processId: '${command:pickProcess}',
        };
    }

    // ---------------------------------------------------------------------------
    // Project analysis helpers
    // ---------------------------------------------------------------------------

    /**
     * Detects the .NET project type by analysing the .csproj file content.
     *
     * Detection heuristics:
     * - **MAUI**: Contains `<UseMaui>true</UseMaui>` or references MAUI workloads
     * - **WPF**: Contains `<UseWPF>true</UseWPF>` or OutputType is WinExe
     * - **Blazor**: References `Microsoft.AspNetCore.Components` or Blazor SDK
     * - **Web API**: Uses `Microsoft.NET.Sdk.Web` SDK
     * - **Console**: OutputType is Exe or uses `Microsoft.NET.Sdk`
     *
     * @param projectPath - Path to the .csproj file.
     * @returns The detected project type.
     */
    private async detectProjectType(projectPath: string): Promise<DotnetProjectType> {
        try {
            const content = await fs.promises.readFile(projectPath, 'utf-8');
            const contentLower = content.toLowerCase();

            // MAUI detection
            if (contentLower.includes('<usemaui>true</usemaui>') ||
                contentLower.includes('microsoft.maui')) {
                return 'maui';
            }

            // WPF detection
            if (contentLower.includes('<usewpf>true</usewpf>') ||
                (contentLower.includes('outputtype') && contentLower.includes('winexe'))) {
                return 'wpf';
            }

            // Blazor detection
            if (contentLower.includes('microsoft.aspnetcore.components') ||
                contentLower.includes('blazor') ||
                contentLower.includes('microsoft.net.sdk.blazorwebassembly')) {
                return 'blazor';
            }

            // Web API detection
            if (content.includes('Microsoft.NET.Sdk.Web') ||
                contentLower.includes('aspnetcore')) {
                return 'webapi';
            }

            // Console application (default for Exe output type)
            return 'console';
        } catch {
            return 'unknown';
        }
    }

    /**
     * Detects the target framework from a .csproj file.
     * Falls back to "net8.0" if detection fails.
     *
     * @param projectPath - Path to the .csproj file.
     * @returns The target framework moniker (e.g., "net8.0").
     */
    private async detectTargetFramework(projectPath: string): Promise<string> {
        try {
            const content = await fs.promises.readFile(projectPath, 'utf-8');

            // Try <TargetFramework> (single framework)
            const singleMatch = content.match(/<TargetFramework>\s*([^<]+)\s*<\/TargetFramework>/i);
            if (singleMatch) {
                return singleMatch[1].trim();
            }

            // Try <TargetFrameworks> (multi-targeting) — use the first one
            const multiMatch = content.match(/<TargetFrameworks>\s*([^<]+)\s*<\/TargetFrameworks>/i);
            if (multiMatch) {
                const frameworks = multiMatch[1].split(';').map(fw => fw.trim());
                return frameworks[0] || 'net8.0';
            }
        } catch {
            // Fall through to default
        }

        return 'net8.0';
    }

    /**
     * Determines the debug adapter type to use.
     *
     * Prefers the standard `coreclr` type provided by the C# extension,
     * falling back to the extension's own `peras-coreclr` type.
     *
     * @returns The debug type string.
     */
    private getDebugType(): string {
        // Check if the C# extension is available and provides coreclr debugging
        const csharpExtension = vscode.extensions.getExtension('ms-dotnettools.csharp');
        if (csharpExtension) {
            return 'coreclr';
        }

        // Fall back to our own debug type
        return 'peras-coreclr';
    }
}
