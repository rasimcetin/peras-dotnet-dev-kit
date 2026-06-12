/**
 * @module configManager
 * @description Configuration manager for the Peras .NET Dev Kit extension.
 * Provides type-safe access to all `peras.*` VS Code workspace settings
 * and supports change-notification callbacks.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';

/** Callback signature for configuration-change listeners. */
export type ConfigurationChangeCallback = (e: vscode.ConfigurationChangeEvent) => void;

/**
 * Centralized, static configuration reader/writer for the extension.
 *
 * Every setting is read from `vscode.workspace.getConfiguration('peras')`.
 * The class also exposes a lightweight observer so other modules can react
 * to configuration changes without importing `vscode.workspace` directly.
 */
export class ConfigManager {
    /** Internal list of registered change listeners. */
    private static readonly _listeners: ConfigurationChangeCallback[] = [];

    /** The disposable that tracks the VS Code configuration-change subscription. */
    private static _subscriptionDisposable: vscode.Disposable | undefined;

    // ──────────────────────────────────────────────
    //  Helpers
    // ──────────────────────────────────────────────

    /**
     * Returns the current `peras` configuration section.
     *
     * @returns The workspace configuration scoped to `peras`.
     */
    private static getConfig(): vscode.WorkspaceConfiguration {
        return vscode.workspace.getConfiguration('peras');
    }

    // ──────────────────────────────────────────────
    //  Dotnet CLI
    // ──────────────────────────────────────────────

    /**
     * Returns the configured path to the `dotnet` CLI executable.
     * Falls back to `'dotnet'` so that the system PATH is used.
     *
     * @returns Absolute path or the bare command name `dotnet`.
     */
    public static getDotnetPath(): string {
        return ConfigManager.getConfig().get<string>('dotnetPath', 'dotnet');
    }

    // ──────────────────────────────────────────────
    //  Build / Run
    // ──────────────────────────────────────────────

    /**
     * Returns the default build configuration (`Debug` or `Release`).
     *
     * @returns `'Debug'` or `'Release'`.
     */
    public static getDefaultConfiguration(): string {
        return ConfigManager.getConfig().get<string>('defaultConfiguration', 'Debug');
    }

    /**
     * Whether the extension should trigger a build automatically when
     * a C# file is saved.
     */
    public static isBuildOnSave(): boolean {
        return ConfigManager.getConfig().get<boolean>('buildOnSave', false);
    }

    /**
     * Whether the extension should run diagnostics analysis when
     * a C# file is saved.
     */
    public static isDiagnosticsOnSave(): boolean {
        return ConfigManager.getConfig().get<boolean>('diagnosticsOnSave', true);
    }

    /**
     * Whether the extension should run `dotnet format` automatically when
     * a C# file is saved.
     */
    public static isFormatOnSave(): boolean {
        return ConfigManager.getConfig().get<boolean>('formatOnSave', false);
    }

    // ──────────────────────────────────────────────
    //  NuGet
    // ──────────────────────────────────────────────

    /**
     * Returns additional local NuGet feed paths configured by the user.
     *
     * @returns Array of absolute directory paths (may be empty).
     */
    public static getLocalNuGetFeedPaths(): string[] {
        return ConfigManager.getConfig().get<string[]>('nuget.localFeedPaths', []);
    }

    /**
     * Returns the path to the global NuGet packages folder.
     * If the user has not configured an override the default
     * `~/.nuget/packages` is returned.
     *
     * @returns Absolute directory path.
     */
    public static getGlobalPackagesFolder(): string {
        const configured = ConfigManager.getConfig().get<string>('nuget.globalPackagesFolder', '');
        if (configured && configured.trim().length > 0) {
            return configured;
        }
        return path.join(os.homedir(), '.nuget', 'packages');
    }

    // ──────────────────────────────────────────────
    //  Hot Reload
    // ──────────────────────────────────────────────

    /**
     * Whether Hot Reload (`dotnet watch`) support is enabled.
     */
    public static isHotReloadEnabled(): boolean {
        return ConfigManager.getConfig().get<boolean>('hotReload.enabled', true);
    }

    // ──────────────────────────────────────────────
    //  Target Frameworks
    // ──────────────────────────────────────────────

    /**
     * Returns the list of supported target framework monikers.
     *
     * @returns E.g. `['net8.0', 'net9.0', 'net10.0']`.
     */
    public static getTargetFrameworks(): string[] {
        return ConfigManager.getConfig().get<string[]>('targetFrameworks', [
            'net8.0',
            'net9.0',
            'net10.0',
        ]);
    }

    // ──────────────────────────────────────────────
    //  Analysis
    // ──────────────────────────────────────────────

    /**
     * Checks whether a specific analysis type is enabled.
     *
     * The setting key is resolved as `peras.analysis.enable<Type>` where
     * `<Type>` is the provided string (e.g. `'UnusedUsings'` →
     * `peras.analysis.enableUnusedUsings`).
     *
     * @param type - PascalCase analysis type name.
     * @returns `true` if the analysis is enabled (defaults to `true`).
     */
    public static isAnalysisEnabled(type: string): boolean {
        const key = `analysis.enable${type}`;
        return ConfigManager.getConfig().get<boolean>(key, true);
    }

    // ──────────────────────────────────────────────
    //  Welcome
    // ──────────────────────────────────────────────

    /**
     * Whether the Welcome view should be shown when no solution is loaded.
     */
    public static isShowWelcomeOnStartup(): boolean {
        return ConfigManager.getConfig().get<boolean>('showWelcomeOnStartup', true);
    }

    // ──────────────────────────────────────────────
    //  Settings writers
    // ──────────────────────────────────────────────

    /**
     * Persists a new default build configuration to the workspace settings.
     *
     * @param configuration - `'Debug'` or `'Release'`.
     */
    public static async setDefaultConfiguration(configuration: string): Promise<void> {
        await ConfigManager.getConfig().update(
            'defaultConfiguration',
            configuration,
            vscode.ConfigurationTarget.Workspace,
        );
    }

    // ──────────────────────────────────────────────
    //  Change observation
    // ──────────────────────────────────────────────

    /**
     * Registers a callback that is invoked whenever any `peras.*`
     * configuration value changes.
     *
     * If this is the first listener the underlying VS Code subscription
     * is created lazily.
     *
     * @param callback - Function to invoke on change.
     * @returns A {@link vscode.Disposable} that removes the listener.
     */
    public static onConfigurationChanged(callback: ConfigurationChangeCallback): vscode.Disposable {
        ConfigManager._listeners.push(callback);

        // Lazily subscribe to the VS Code event the first time a listener
        // is registered.
        if (!ConfigManager._subscriptionDisposable) {
            ConfigManager._subscriptionDisposable = vscode.workspace.onDidChangeConfiguration(
                (e: vscode.ConfigurationChangeEvent) => {
                    if (e.affectsConfiguration('peras')) {
                        for (const listener of ConfigManager._listeners) {
                            try {
                                listener(e);
                            } catch (err) {
                                // Swallow listener errors to avoid breaking the
                                // notification chain.
                                console.error('[Peras ConfigManager] Listener error:', err);
                            }
                        }
                    }
                },
            );
        }

        return new vscode.Disposable(() => {
            const idx = ConfigManager._listeners.indexOf(callback);
            if (idx !== -1) {
                ConfigManager._listeners.splice(idx, 1);
            }

            // If all listeners have been removed, dispose the VS Code
            // subscription to avoid dangling event handlers.
            if (ConfigManager._listeners.length === 0 && ConfigManager._subscriptionDisposable) {
                ConfigManager._subscriptionDisposable.dispose();
                ConfigManager._subscriptionDisposable = undefined;
            }
        });
    }
}
