/**
 * @fileoverview Hot Reload manager using `dotnet watch`.
 *
 * Manages a VS Code terminal running `dotnet watch run` for live code reloading
 * during development. Integrates with the status bar to indicate hot reload state.
 */

import * as vscode from 'vscode';

/**
 * Minimal interface for the DotnetCli dependency.
 * Only requires path resolution — actual execution happens via the terminal.
 */
export interface IHotReloadCli {
    /**
     * Returns the path to the dotnet CLI executable.
     */
    getDotnetPath(): string;
}

/**
 * Callback type for updating the status bar to reflect hot reload state.
 *
 * @param active - Whether hot reload is currently running.
 * @param projectName - The name of the project being watched (shown in status bar).
 */
export type StatusBarUpdateCallback = (active: boolean, projectName?: string) => void;

/**
 * Manages .NET Hot Reload via `dotnet watch run` in a dedicated VS Code terminal.
 *
 * Features:
 * - Creates a terminal with a recognizable name ("🔥 Hot Reload")
 * - Monitors terminal close events to update state
 * - Provides start/stop/restart lifecycle
 * - Integrates with the extension's status bar
 *
 * @example
 * ```typescript
 * const hotReload = new HotReloadManager(cli, (active, name) => {
 *     statusBar.setHotReloadActive(active, name);
 * });
 * await hotReload.start('/path/to/project.csproj', 'Debug');
 * // Later...
 * hotReload.stop();
 * ```
 */
export class HotReloadManager implements vscode.Disposable {
    private terminal: vscode.Terminal | undefined;
    private running: boolean = false;
    private currentProjectPath: string | undefined;
    private currentConfiguration: string | undefined;
    private readonly disposables: vscode.Disposable[] = [];
    private readonly cli: IHotReloadCli;
    private readonly onStatusBarUpdate: StatusBarUpdateCallback;

    /** Terminal name constant for identification. */
    private static readonly TERMINAL_NAME = '🔥 Hot Reload';

    /**
     * Creates a new HotReloadManager instance.
     *
     * @param cli - The DotnetCli wrapper for resolving the dotnet executable path.
     * @param onStatusBarUpdate - Callback invoked when hot reload state changes,
     *                            used to update the extension's status bar.
     */
    constructor(cli: IHotReloadCli, onStatusBarUpdate: StatusBarUpdateCallback) {
        this.cli = cli;
        this.onStatusBarUpdate = onStatusBarUpdate;

        // Listen for terminal close events to detect when the user
        // or system closes the hot reload terminal
        const closeListener = vscode.window.onDidCloseTerminal(closedTerminal => {
            if (closedTerminal === this.terminal) {
                this.handleTerminalClosed();
            }
        });

        this.disposables.push(closeListener);
    }

    /**
     * Starts hot reload by creating a new terminal and running `dotnet watch run`.
     *
     * If hot reload is already running, it will be stopped first (effectively
     * performing a restart). The terminal is brought to focus so the user can
     * see the watch output.
     *
     * @param projectPath - Absolute path to the .csproj file to watch.
     * @param configuration - Build configuration (e.g., "Debug" or "Release").
     */
    public async start(projectPath: string, configuration: string): Promise<void> {
        // Stop any existing session first
        if (this.running) {
            this.stop();
            // Brief pause to allow terminal cleanup
            await this.delay(500);
        }

        const dotnetPath = this.cli.getDotnetPath();
        const hotReloadEnabled = vscode.workspace
            .getConfiguration('peras.hotReload')
            .get<boolean>('enabled', true);

        if (!hotReloadEnabled) {
            vscode.window.showWarningMessage(
                'Hot Reload is disabled in settings. Enable "peras.hotReload.enabled" to use this feature.'
            );
            return;
        }

        // Create a new terminal with a distinctive name
        this.terminal = vscode.window.createTerminal({
            name: HotReloadManager.TERMINAL_NAME,
            iconPath: new vscode.ThemeIcon('flame'),
        });

        // Build the dotnet watch command
        const command = [
            dotnetPath,
            'watch',
            'run',
            '--project', `"${projectPath}"`,
            '--configuration', configuration,
        ].join(' ');

        this.terminal.sendText(command);
        this.terminal.show(/* preserveFocus */ false);

        this.running = true;
        this.currentProjectPath = projectPath;
        this.currentConfiguration = configuration;

        // Extract project name for display
        const projectName = this.extractProjectName(projectPath);
        this.onStatusBarUpdate(true, projectName);

        vscode.window.showInformationMessage(
            `🔥 Hot Reload started for ${projectName}`
        );
    }

    /**
     * Stops the current hot reload session by disposing the terminal.
     *
     * Safe to call even if hot reload is not running (no-op in that case).
     */
    public stop(): void {
        if (this.terminal) {
            this.terminal.dispose();
            this.terminal = undefined;
        }

        if (this.running) {
            this.running = false;
            this.onStatusBarUpdate(false);

            const projectName = this.currentProjectPath
                ? this.extractProjectName(this.currentProjectPath)
                : 'project';

            vscode.window.showInformationMessage(
                `Hot Reload stopped for ${projectName}`
            );
        }

        this.currentProjectPath = undefined;
        this.currentConfiguration = undefined;
    }

    /**
     * Returns whether hot reload is currently active.
     *
     * @returns `true` if a hot reload terminal is running.
     */
    public isRunning(): boolean {
        return this.running;
    }

    /**
     * Restarts hot reload for a project.
     *
     * If no arguments are provided and a session was previously active,
     * it restarts with the same project and configuration.
     *
     * @param projectPath - Absolute path to the .csproj file (defaults to current).
     * @param configuration - Build configuration (defaults to current or "Debug").
     */
    public async restart(projectPath?: string, configuration?: string): Promise<void> {
        const targetProject = projectPath ?? this.currentProjectPath;
        const targetConfig = configuration ?? this.currentConfiguration ?? 'Debug';

        if (!targetProject) {
            vscode.window.showWarningMessage(
                'No project specified for Hot Reload restart.'
            );
            return;
        }

        await this.start(targetProject, targetConfig);
    }

    /**
     * Disposes all resources held by this manager.
     * Stops hot reload if running and cleans up event listeners.
     */
    public dispose(): void {
        this.stop();

        for (const disposable of this.disposables) {
            disposable.dispose();
        }

        this.disposables.length = 0;
    }

    /**
     * Handles the terminal being closed by the user or system.
     * Updates internal state and the status bar.
     */
    private handleTerminalClosed(): void {
        this.terminal = undefined;
        this.running = false;
        this.onStatusBarUpdate(false);
        this.currentProjectPath = undefined;
        this.currentConfiguration = undefined;
    }

    /**
     * Extracts a human-friendly project name from a .csproj path.
     *
     * @param projectPath - Full path to the .csproj file.
     * @returns The project name without the .csproj extension.
     */
    private extractProjectName(projectPath: string): string {
        const segments = projectPath.replace(/\\/g, '/').split('/');
        const fileName = segments[segments.length - 1] || 'project';
        return fileName.replace(/\.csproj$/i, '');
    }

    /**
     * Returns a promise that resolves after a given number of milliseconds.
     */
    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
