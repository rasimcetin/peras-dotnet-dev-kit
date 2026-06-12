/**
 * @module statusBarManager
 * @description Manages the VS Code status-bar items that surface key
 * .NET project state at a glance: SDK version, build configuration,
 * target framework, build status, and hot-reload indicator.
 */

import * as vscode from 'vscode';
import { DotnetCli } from '../projectManager/dotnetCli';
import { ConfigManager } from '../config/configManager';

/** Possible build-status states for the status-bar indicator. */
export type BuildStatus = 'idle' | 'building' | 'success' | 'error';

/**
 * Creates, updates, and disposes the five status-bar items used by
 * the Peras .NET Dev Kit extension.
 *
 * | Item              | Alignment | Priority | Codicon              |
 * |-------------------|-----------|----------|----------------------|
 * | SDK Version       | Left      | 100      | `$(dot-net)`         |
 * | Configuration     | Left      | 99       | `$(gear)`            |
 * | Target Framework  | Left      | 98       | `$(target)`          |
 * | Build Status      | Left      | 97       | varies               |
 * | Hot Reload        | Right     | 100      | `$(flame)`           |
 *
 * @example
 * ```ts
 * const bar = new StatusBarManager(dotnetCli);
 * await bar.initialize();
 * context.subscriptions.push(bar);
 * ```
 */
export class StatusBarManager implements vscode.Disposable {
    private readonly cli: DotnetCli;

    // Status bar items
    private readonly sdkVersionItem: vscode.StatusBarItem;
    private readonly configurationItem: vscode.StatusBarItem;
    private readonly targetFrameworkItem: vscode.StatusBarItem;
    private readonly buildStatusItem: vscode.StatusBarItem;
    private readonly hotReloadItem: vscode.StatusBarItem;

    /** Tracks current build status so consumers can query it. */
    private currentBuildStatus: BuildStatus = 'idle';

    /** Configuration change listener disposable. */
    private readonly configDisposable: vscode.Disposable;

    /**
     * @param cli - The shared {@link DotnetCli} instance used to query SDK info.
     */
    constructor(cli: DotnetCli) {
        this.cli = cli;

        // 1. SDK Version (left, priority 100)
        this.sdkVersionItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Left,
            100,
        );
        this.sdkVersionItem.command = 'peras.showSdkInfo';
        this.sdkVersionItem.tooltip = 'Click to view .NET SDK information';

        // 2. Configuration (left, priority 99)
        this.configurationItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Left,
            99,
        );
        this.configurationItem.command = 'peras.selectConfiguration';
        this.configurationItem.tooltip = 'Click to toggle build configuration';

        // 3. Target Framework (left, priority 98)
        this.targetFrameworkItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Left,
            98,
        );
        this.targetFrameworkItem.command = 'peras.selectTargetFramework';
        this.targetFrameworkItem.tooltip = 'Click to select target framework';

        // 4. Build Status (left, priority 97)
        this.buildStatusItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Left,
            97,
        );
        this.buildStatusItem.tooltip = 'Build status';

        // 5. Hot Reload (right, priority 100)
        this.hotReloadItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            100,
        );
        this.hotReloadItem.command = 'peras.stopHotReload';
        this.hotReloadItem.tooltip = 'Hot Reload is active — click to stop';

        // React to configuration changes (e.g. user toggles default config).
        this.configDisposable = ConfigManager.onConfigurationChanged((e) => {
            if (e.affectsConfiguration('peras.defaultConfiguration')) {
                this.setConfiguration(ConfigManager.getDefaultConfiguration());
            }
            if (e.affectsConfiguration('peras.targetFrameworks')) {
                const frameworks = ConfigManager.getTargetFrameworks();
                if (frameworks.length > 0) {
                    this.setTargetFramework(frameworks[0]);
                }
            }
        });
    }

    // ──────────────────────────────────────────────
    //  Initialization
    // ──────────────────────────────────────────────

    /**
     * Detects the installed .NET SDK and populates all status-bar items.
     *
     * Call this once during extension activation after the CLI has been
     * verified as available.
     */
    public async initialize(): Promise<void> {
        // SDK Version
        try {
            const version = await this.cli.getVersion();
            this.sdkVersionItem.text = `$(dot-net) .NET ${version}`;
            this.sdkVersionItem.show();
        } catch {
            this.sdkVersionItem.text = '$(dot-net) .NET (not found)';
            this.sdkVersionItem.backgroundColor = new vscode.ThemeColor(
                'statusBarItem.warningBackground',
            );
            this.sdkVersionItem.show();
        }

        // Configuration
        const config = ConfigManager.getDefaultConfiguration();
        this.setConfiguration(config);
        this.configurationItem.show();

        // Target Framework
        const frameworks = ConfigManager.getTargetFrameworks();
        if (frameworks.length > 0) {
            this.setTargetFramework(frameworks[0]);
        }
        this.targetFrameworkItem.show();

        // Build Status — idle by default
        this.setBuildStatus('idle');
        this.buildStatusItem.show();

        // Hot Reload — hidden until explicitly activated
        this.hotReloadItem.hide();
    }

    // ──────────────────────────────────────────────
    //  Mutators
    // ──────────────────────────────────────────────

    /**
     * Updates the build-status indicator icon and text.
     *
     * @param status - One of `'idle'`, `'building'`, `'success'`, or `'error'`.
     */
    public setBuildStatus(status: BuildStatus): void {
        this.currentBuildStatus = status;

        switch (status) {
            case 'idle':
                this.buildStatusItem.text = '$(circle-outline) Ready';
                this.buildStatusItem.backgroundColor = undefined;
                this.buildStatusItem.color = undefined;
                break;
            case 'building':
                this.buildStatusItem.text = '$(loading~spin) Building…';
                this.buildStatusItem.backgroundColor = undefined;
                this.buildStatusItem.color = undefined;
                break;
            case 'success':
                this.buildStatusItem.text = '$(check) Build succeeded';
                this.buildStatusItem.backgroundColor = undefined;
                this.buildStatusItem.color = new vscode.ThemeColor(
                    'testing.iconPassed',
                );
                break;
            case 'error':
                this.buildStatusItem.text = '$(error) Build failed';
                this.buildStatusItem.backgroundColor = new vscode.ThemeColor(
                    'statusBarItem.errorBackground',
                );
                this.buildStatusItem.color = undefined;
                break;
        }
    }

    /**
     * Returns the current build status.
     */
    public getBuildStatus(): BuildStatus {
        return this.currentBuildStatus;
    }

    private currentConfiguration: string = 'Debug';
    private currentTargetFramework: string = 'net8.0';

    /**
     * Updates the configuration display.
     *
     * @param config - E.g. `'Debug'` or `'Release'`.
     */
    public setConfiguration(config: string): void {
        this.currentConfiguration = config;
        this.configurationItem.text = `$(gear) ${config}`;
    }

    /**
     * Gets the active configuration.
     */
    public getConfiguration(): string {
        return this.currentConfiguration;
    }

    /**
     * Updates the target-framework display.
     *
     * @param framework - E.g. `'net9.0'`.
     */
    public setTargetFramework(framework: string): void {
        this.currentTargetFramework = framework;
        this.targetFrameworkItem.text = `$(target) ${framework}`;
    }

    /**
     * Gets the active target framework.
     */
    public getTargetFramework(): string {
        return this.currentTargetFramework;
    }

    /**
     * Shows or hides the Hot Reload flame icon.
     *
     * @param active - `true` to show, `false` to hide.
     */
    public setHotReloadActive(active: boolean): void {
        if (active) {
            this.hotReloadItem.text = '$(flame) Hot Reload';
            this.hotReloadItem.backgroundColor = new vscode.ThemeColor(
                'statusBarItem.warningBackground',
            );
            this.hotReloadItem.show();
        } else {
            this.hotReloadItem.hide();
        }
    }

    // ──────────────────────────────────────────────
    //  Disposal
    // ──────────────────────────────────────────────

    /**
     * Disposes all status-bar items and event listeners.
     */
    public dispose(): void {
        this.sdkVersionItem.dispose();
        this.configurationItem.dispose();
        this.targetFrameworkItem.dispose();
        this.buildStatusItem.dispose();
        this.hotReloadItem.dispose();
        this.configDisposable.dispose();
    }
}
