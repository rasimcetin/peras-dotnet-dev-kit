/**
 * @fileoverview Debug adapter descriptor factory for .NET debugging.
 *
 * Locates the vsdbg (Visual Studio Debugger for .NET Core) executable
 * on the local machine and returns a DebugAdapterExecutable pointing to it.
 *
 * Search locations (in order):
 * 1. C# extension's bundled debugger (ms-dotnettools.csharp)
 * 2. .NET tools store (%USERPROFILE%\.dotnet\tools\.store)
 * 3. VS Code extensions directory (fallback glob pattern)
 *
 * If vsdbg is not found, provides guidance to install the C# extension
 * or the debugger manually.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

/**
 * Factory that creates the debug adapter descriptor used to launch
 * the .NET Core debugger for each debug session.
 *
 * @example
 * ```typescript
 * const factory = new DotnetDebugAdapterFactory();
 * context.subscriptions.push(
 *     vscode.debug.registerDebugAdapterDescriptorFactory('peras-coreclr', factory)
 * );
 * ```
 */
export class DotnetDebugAdapterFactory implements vscode.DebugAdapterDescriptorFactory {

    /**
     * Creates a debug adapter descriptor for the given debug session.
     *
     * The factory first checks whether the C# extension (ms-dotnettools.csharp)
     * is installed — if so, it delegates debugging to the `coreclr` debug type
     * by returning `undefined` (letting VS Code fall through to the default adapter).
     *
     * If the C# extension is not present, it searches for the standalone vsdbg
     * debugger on disk and returns a `DebugAdapterExecutable`.
     *
     * @param session - The debug session being started.
     * @returns A DebugAdapterExecutable pointing to vsdbg, or `undefined`
     *          to use the default adapter from the C# extension.
     */
    public async createDebugAdapterDescriptor(
        session: vscode.DebugSession
    ): Promise<vscode.DebugAdapterDescriptor | undefined> {
        // Strategy 1: Delegate to the C# extension if available
        const csharpExtension = vscode.extensions.getExtension('ms-dotnettools.csharp');
        if (csharpExtension) {
            // The C# extension provides its own coreclr debug adapter.
            // If the session type is already 'coreclr', VS Code will use the C# extension.
            // For 'peras-coreclr', we can redirect by returning undefined to let
            // VS Code try the inline implementation or show a helpful message.
            const vsdbgPath = this.findVsdbgInCSharpExtension(csharpExtension);
            if (vsdbgPath) {
                return new vscode.DebugAdapterExecutable(vsdbgPath, ['--interpreter=vscode']);
            }
        }

        // Strategy 2: Look for vsdbg in common local locations
        const vsdbgPath = await this.findVsdbg();

        if (vsdbgPath) {
            return new vscode.DebugAdapterExecutable(vsdbgPath, ['--interpreter=vscode']);
        }

        // Strategy 3: No debugger found — show helpful guidance
        await this.showDebuggerNotFoundMessage();
        return undefined;
    }

    /**
     * Attempts to find vsdbg within the C# extension's installation directory.
     *
     * The C# extension typically bundles vsdbg at:
     * `~/.vscode/extensions/ms-dotnettools.csharp-{version}/.debugger/{platform}/vsdbg`
     *
     * @param extension - The C# VS Code extension reference.
     * @returns Absolute path to vsdbg, or `undefined` if not found.
     */
    private findVsdbgInCSharpExtension(
        extension: vscode.Extension<unknown>
    ): string | undefined {
        const extensionPath = extension.extensionPath;

        // Platform-specific debugger subdirectory
        const platform = this.getDebuggerPlatformFolder();
        const vsdbgName = this.getVsdbgExecutableName();

        // Common paths within the C# extension
        const candidatePaths = [
            path.join(extensionPath, '.debugger', platform, vsdbgName),
            path.join(extensionPath, '.debugger', vsdbgName),
            // Newer extension versions may use a different layout
            path.join(extensionPath, 'debugAdapters', platform, vsdbgName),
            path.join(extensionPath, 'debugAdapters', vsdbgName),
        ];

        for (const candidate of candidatePaths) {
            if (fs.existsSync(candidate)) {
                return candidate;
            }
        }

        return undefined;
    }

    /**
     * Searches for vsdbg in well-known local directories outside of VS Code extensions.
     *
     * Search locations:
     * - Windows: `%USERPROFILE%\.dotnet\tools\.store\` (nested vsdbg directories)
     * - Cross-platform: `~/.vsdbg/` (JetBrains/Rider installation path)
     * - Environment PATH fallback
     *
     * @returns Absolute path to vsdbg, or `undefined` if not found.
     */
    private async findVsdbg(): Promise<string | undefined> {
        const homeDir = process.env['USERPROFILE'] || process.env['HOME'] || '';
        const vsdbgName = this.getVsdbgExecutableName();

        // Candidate directories to search
        const searchDirs: string[] = [
            // Standard .NET tools store
            path.join(homeDir, '.dotnet', 'tools', '.store'),
            // Common standalone installation path
            path.join(homeDir, '.vsdbg', 'vs2022'),
            path.join(homeDir, '.vsdbg'),
            // VS Code extensions directory for C# extension (if not caught above)
            path.join(homeDir, '.vscode', 'extensions'),
        ];

        for (const dir of searchDirs) {
            const found = await this.searchDirectoryForVsdbg(dir, vsdbgName);
            if (found) {
                return found;
            }
        }

        return undefined;
    }

    /**
     * Recursively searches a directory tree for the vsdbg executable.
     * Limits recursion depth to avoid overly long searches.
     *
     * @param dir - Directory to search.
     * @param execName - The vsdbg executable name for the current platform.
     * @param depth - Current recursion depth (max 5).
     * @returns Absolute path to vsdbg, or `undefined` if not found.
     */
    private async searchDirectoryForVsdbg(
        dir: string,
        execName: string,
        depth: number = 0
    ): Promise<string | undefined> {
        if (depth > 5 || !fs.existsSync(dir)) {
            return undefined;
        }

        try {
            const entries = await fs.promises.readdir(dir, { withFileTypes: true });

            // Check for the executable in this directory
            for (const entry of entries) {
                if (!entry.isDirectory() && entry.name === execName) {
                    const fullPath = path.join(dir, entry.name);
                    try {
                        await fs.promises.access(fullPath, fs.constants.X_OK);
                        return fullPath;
                    } catch {
                        // Not executable, skip
                    }
                }
            }

            // Recurse into subdirectories (with priority for known patterns)
            const priorityDirs = entries
                .filter(e => e.isDirectory())
                .sort((a, b) => {
                    // Prioritize directories that look debugger-related
                    const aScore = this.directoryPriority(a.name);
                    const bScore = this.directoryPriority(b.name);
                    return bScore - aScore;
                });

            for (const subDir of priorityDirs) {
                const result = await this.searchDirectoryForVsdbg(
                    path.join(dir, subDir.name),
                    execName,
                    depth + 1
                );
                if (result) {
                    return result;
                }
            }
        } catch {
            // Permission denied or other fs error, skip
        }

        return undefined;
    }

    /**
     * Assigns a priority score to a directory name for search ordering.
     * Higher scores are searched first.
     */
    private directoryPriority(name: string): number {
        const lower = name.toLowerCase();
        if (lower.includes('vsdbg') || lower.includes('debugger') || lower.includes('debug')) {
            return 10;
        }
        if (lower.includes('csharp') || lower.includes('dotnet') || lower.includes('coreclr')) {
            return 5;
        }
        if (lower.startsWith('ms-dotnettools')) {
            return 8;
        }
        return 0;
    }

    /**
     * Shows an informational message when the debugger cannot be found,
     * with action buttons to help the user resolve the issue.
     */
    private async showDebuggerNotFoundMessage(): Promise<void> {
        const action = await vscode.window.showErrorMessage(
            '.NET debugger (vsdbg) not found. Install the C# extension for full debugging support, ' +
            'or install vsdbg manually.',
            'Install C# Extension',
            'Open Documentation'
        );

        if (action === 'Install C# Extension') {
            await vscode.commands.executeCommand(
                'workbench.extensions.installExtension',
                'ms-dotnettools.csharp'
            );
        } else if (action === 'Open Documentation') {
            await vscode.env.openExternal(
                vscode.Uri.parse('https://github.com/dotnet/vscode-csharp/wiki/Debugging')
            );
        }
    }

    /**
     * Returns the platform-specific subfolder name used by the C# extension
     * for its bundled debugger.
     */
    private getDebuggerPlatformFolder(): string {
        switch (process.platform) {
            case 'win32':
                return process.arch === 'arm64' ? 'win-arm64' : 'win7-x64';
            case 'darwin':
                return process.arch === 'arm64' ? 'osx-arm64' : 'osx-x64';
            case 'linux':
                return process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64';
            default:
                return 'linux-x64';
        }
    }

    /**
     * Returns the vsdbg executable name for the current platform.
     */
    private getVsdbgExecutableName(): string {
        return process.platform === 'win32' ? 'vsdbg.exe' : 'vsdbg';
    }
}
