/**
 * @fileoverview NuGet package management operations.
 *
 * Provides a high-level API for managing NuGet packages in .NET projects:
 * listing installed packages, adding/removing/updating packages, searching
 * the local cache, and checking for updates against cached versions.
 *
 * All operations work offline by delegating CLI work to the DotnetCli
 * wrapper and cache queries to NuGetCacheReader.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import { NuGetCacheReader, CachedPackageInfo, PackageMetadata } from './nugetCacheReader';

/**
 * Represents a NuGet package currently installed in a project.
 */
export interface InstalledPackage {
    /** The package name/identifier. */
    name: string;
    /** The version requested in the project file (may contain ranges). */
    requestedVersion: string;
    /** The actual resolved version installed. */
    resolvedVersion: string;
}

/**
 * Information about an available update for an installed package.
 */
export interface PackageUpdateInfo {
    /** The package name/identifier. */
    name: string;
    /** The currently installed version. */
    currentVersion: string;
    /** The highest version available in the local cache. */
    latestCachedVersion: string;
}

/**
 * Information about a package's versions across the solution.
 */
export interface PackageConsolidationInfo {
    /** The package name/identifier. */
    name: string;
    /** The versions used across different projects. */
    projects: { projectPath: string; projectName: string; version: string }[];
}

/**
 * Minimal interface for the DotnetCli dependency.
 * This allows the NuGetManager to remain decoupled from the concrete CLI implementation.
 */
export interface IDotnetCli {
    /**
     * Executes a dotnet CLI command and returns the stdout output.
     * @param args - Array of arguments to pass to the dotnet command.
     * @param cwd - Working directory for the command.
     * @returns The stdout output as a string.
     * @throws If the command fails.
     */
    execute(args: string[], cwd?: string): Promise<string>;
}

/**
 * High-level NuGet package manager that combines CLI operations with
 * local cache browsing for a complete offline-first package management experience.
 *
 * @example
 * ```typescript
 * const manager = new NuGetManager(dotnetCli, cacheReader);
 * const installed = await manager.getInstalledPackages('/path/to/project.csproj');
 * await manager.addPackage('/path/to/project.csproj', 'Newtonsoft.Json', '13.0.3');
 * ```
 */
export class NuGetManager {
    private readonly cli: IDotnetCli;
    private readonly cacheReader: NuGetCacheReader;
    private readonly outputChannel: vscode.OutputChannel;

    /**
     * Creates a new NuGetManager instance.
     *
     * @param cli - The DotnetCli wrapper for executing dotnet commands.
     * @param cacheReader - The NuGetCacheReader for offline cache browsing.
     * @param outputChannel - The unified output channel for logging.
     */
    constructor(cli: IDotnetCli, cacheReader: NuGetCacheReader, outputChannel?: vscode.OutputChannel) {
        this.cli = cli;
        this.cacheReader = cacheReader;
        this.outputChannel = outputChannel || vscode.window.createOutputChannel('Peras .NET Dev Kit');
    }

    /**
     * Retrieves the list of NuGet packages installed in a project by
     * running `dotnet list package`.
     *
     * Parses the tabular CLI output to extract package names and versions.
     *
     * @param projectPath - Absolute path to the .csproj file.
     * @returns Array of installed packages with their version information.
     */
    public async getInstalledPackages(projectPath: string): Promise<InstalledPackage[]> {
        const packages: InstalledPackage[] = [];

        try {
            const cwd = path.dirname(projectPath);
            const output = await this.cli.execute(
                ['list', projectPath, 'package'],
                cwd
            );

            // Parse the dotnet list package output.
            // Example output format:
            //   Project 'MyApp' has the following package references
            //      [net8.0]:
            //      Top-level Package             Requested   Resolved
            //      > Newtonsoft.Json              13.0.3      13.0.3
            const lines = output.split('\n');

            for (const line of lines) {
                const trimmed = line.trim();

                // Match lines starting with '>' which indicate package entries
                const packageMatch = trimmed.match(
                    /^>\s+(\S+)\s+(\S+)\s+(\S+)\s*$/
                );

                if (packageMatch) {
                    packages.push({
                        name: packageMatch[1],
                        requestedVersion: packageMatch[2],
                        resolvedVersion: packageMatch[3],
                    });
                }
            }
        } catch (err) {
            this.outputChannel.appendLine(`Error listing installed packages for "${projectPath}": ${err}`);
            vscode.window.showErrorMessage(
                `Failed to list NuGet packages. Ensure the project file is valid.`
            );
        }

        return packages;
    }

    /**
     * Adds a NuGet package to a project using `dotnet add package`.
     *
     * If a version is specified, that exact version is added. Otherwise,
     * the CLI will resolve the best available version (from local cache
     * or configured feeds).
     *
     * @param projectPath - Absolute path to the .csproj file.
     * @param packageId - The NuGet package identifier to add.
     * @param version - Optional specific version to install.
     * @throws If the dotnet command fails.
     */
    public async addPackage(projectPath: string, packageId: string, version?: string): Promise<void> {
        const args = ['add', projectPath, 'package', packageId];

        if (version) {
            args.push('--version', version);
        }

        try {
            const cwd = path.dirname(projectPath);
            await this.cli.execute(args, cwd);
            this.outputChannel.appendLine(`Added package "${packageId}"${version ? ` v${version}` : ''} to ${path.basename(projectPath)}`);
            vscode.window.showInformationMessage(
                `Package "${packageId}"${version ? ` v${version}` : ''} added successfully.`
            );
        } catch (err) {
            this.outputChannel.appendLine(`Error adding package "${packageId}": ${err}`);
            vscode.window.showErrorMessage(
                `Failed to add package "${packageId}". Check the output channel for details.`
            );
            throw err;
        }
    }

    /**
     * Removes a NuGet package from a project using `dotnet remove package`.
     *
     * @param projectPath - Absolute path to the .csproj file.
     * @param packageId - The NuGet package identifier to remove.
     * @throws If the dotnet command fails.
     */
    public async removePackage(projectPath: string, packageId: string): Promise<void> {
        const args = ['remove', projectPath, 'package', packageId];

        try {
            const cwd = path.dirname(projectPath);
            await this.cli.execute(args, cwd);
            this.outputChannel.appendLine(`Removed package "${packageId}" from ${path.basename(projectPath)}`);
            vscode.window.showInformationMessage(
                `Package "${packageId}" removed successfully.`
            );
        } catch (err) {
            this.outputChannel.appendLine(`Error removing package "${packageId}": ${err}`);
            vscode.window.showErrorMessage(
                `Failed to remove package "${packageId}". Check the output channel for details.`
            );
            throw err;
        }
    }

    /**
     * Updates a NuGet package to a specific version using `dotnet add package --version`.
     *
     * This effectively replaces the existing version reference in the project file.
     *
     * @param projectPath - Absolute path to the .csproj file.
     * @param packageId - The NuGet package identifier to update.
     * @param version - The target version to update to.
     * @throws If the dotnet command fails.
     */
    public async updatePackage(projectPath: string, packageId: string, version: string): Promise<void> {
        const args = ['add', projectPath, 'package', packageId, '--version', version];

        try {
            const cwd = path.dirname(projectPath);
            await this.cli.execute(args, cwd);
            this.outputChannel.appendLine(`Updated package "${packageId}" to v${version} in ${path.basename(projectPath)}`);
            vscode.window.showInformationMessage(
                `Package "${packageId}" updated to v${version}.`
            );
        } catch (err) {
            this.outputChannel.appendLine(`Error updating package "${packageId}": ${err}`);
            vscode.window.showErrorMessage(
                `Failed to update package "${packageId}". Check the output channel for details.`
            );
            throw err;
        }
    }

    /**
     * Searches the local NuGet cache for packages matching a query string.
     *
     * This is an offline-only operation — no network requests are made.
     *
     * @param query - Case-insensitive search query matched against package IDs.
     * @returns Array of matching cached package summaries.
     */
    public async searchPackages(query: string): Promise<CachedPackageInfo[]> {
        return this.cacheReader.searchCachedPackages(query);
    }

    /**
     * Retrieves detailed metadata for a specific package from the local cache.
     *
     * @param packageId - The NuGet package identifier.
     * @param version - Optional specific version. If omitted, uses the latest cached version.
     * @returns Package metadata parsed from the .nuspec file, or `undefined` if not cached.
     */
    public async getPackageDetails(packageId: string, version?: string): Promise<PackageMetadata | undefined> {
        return this.cacheReader.getPackageMetadata(packageId, version);
    }

    /**
     * Compares installed package versions against the local cache to find
     * available updates.
     *
     * A package is reported as having an update if a higher version exists
     * in the local cache than what is currently installed.
     *
     * @param projectPath - Absolute path to the .csproj file.
     * @returns Array of packages with available updates from the local cache.
     */
    public async checkForUpdates(projectPath: string): Promise<PackageUpdateInfo[]> {
        const updates: PackageUpdateInfo[] = [];

        try {
            const installed = await this.getInstalledPackages(projectPath);

            for (const pkg of installed) {
                const cachedVersions = await this.cacheReader.getPackageVersions(pkg.name);

                if (cachedVersions.length === 0) {
                    continue;
                }

                const latestCached = cachedVersions[cachedVersions.length - 1];

                // Only report as update if the cached version is actually newer
                if (latestCached && this.isNewerVersion(latestCached, pkg.resolvedVersion)) {
                    updates.push({
                        name: pkg.name,
                        currentVersion: pkg.resolvedVersion,
                        latestCachedVersion: latestCached,
                    });
                }
            }
        } catch (err) {
            this.outputChannel.appendLine(`Error checking for updates: ${err}`);
        }

        return updates;
    }

    /**
     * Compares two version strings to determine if `candidate` is newer than `current`.
     *
     * Uses simple numeric segment comparison with support for pre-release suffixes.
     *
     * @param candidate - The potential newer version.
     * @param current - The currently installed version.
     * @returns `true` if candidate is a higher version than current.
     */
    private isNewerVersion(candidate: string, current: string): boolean {
        const partsA = candidate.split(/[.\-]/);
        const partsB = current.split(/[.\-]/);
        const maxLen = Math.max(partsA.length, partsB.length);

        for (let i = 0; i < maxLen; i++) {
            const segA = partsA[i] ?? '';
            const segB = partsB[i] ?? '';

            const numA = parseInt(segA, 10);
            const numB = parseInt(segB, 10);

            if (!isNaN(numA) && !isNaN(numB)) {
                if (numA > numB) {
                    return true;
                }
                if (numA < numB) {
                    return false;
                }
            } else {
                // Non-numeric segments: pre-release tags, etc.
                const cmp = segA.localeCompare(segB);
                if (cmp !== 0) {
                    return cmp > 0;
                }
            }
        }

        return false; // Equal versions
    }

    /**
     * Aggregates package versions across all projects in the workspace to find consolidation opportunities.
     * @returns Array of packages with their versions across projects.
     */
    public async getSolutionPackages(): Promise<PackageConsolidationInfo[]> {
        const csprojFiles = await vscode.workspace.findFiles('**/*.csproj', '**/bin/**,**/obj/**,**/node_modules/**');
        const packageMap = new Map<string, { projectPath: string; projectName: string; version: string }[]>();

        for (const file of csprojFiles) {
            const installed = await this.getInstalledPackages(file.fsPath);
            const projectName = path.basename(file.fsPath, '.csproj');
            for (const pkg of installed) {
                if (!packageMap.has(pkg.name)) {
                    packageMap.set(pkg.name, []);
                }
                packageMap.get(pkg.name)!.push({
                    projectPath: file.fsPath,
                    projectName: projectName,
                    version: pkg.resolvedVersion
                });
            }
        }

        const result: PackageConsolidationInfo[] = [];
        for (const [name, projects] of packageMap.entries()) {
            result.push({ name, projects });
        }
        return result;
    }

    /**
     * Updates a package to a specific version across all projects in the workspace that currently reference it.
     * @param packageId - The package identifier.
     * @param targetVersion - The target version to consolidate to.
     */
    public async consolidatePackage(packageId: string, targetVersion: string): Promise<void> {
        const csprojFiles = await vscode.workspace.findFiles('**/*.csproj', '**/bin/**,**/obj/**,**/node_modules/**');
        for (const file of csprojFiles) {
            const installed = await this.getInstalledPackages(file.fsPath);
            if (installed.some(p => p.name === packageId)) {
                await this.updatePackage(file.fsPath, packageId, targetVersion);
            }
        }
        vscode.window.showInformationMessage(`Package "${packageId}" consolidated to v${targetVersion} across the solution.`);
    }
}
