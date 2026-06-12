/**
 * @fileoverview NuGet local cache reader for offline package browsing.
 *
 * Reads the local NuGet global packages folder (~/.nuget/packages) to provide
 * offline package discovery, metadata extraction, and search. Parses .nuspec
 * XML files using fast-xml-parser.
 *
 * Cache structure: ~/.nuget/packages/{package-id}/{version}/{package-id}.nuspec
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { XMLParser } from 'fast-xml-parser';

/**
 * Summary information about a cached NuGet package and its available versions.
 */
export interface CachedPackageInfo {
    /** The NuGet package identifier (e.g., "Newtonsoft.Json"). */
    id: string;
    /** All locally cached versions of this package. */
    versions: string[];
    /** The highest version available in the local cache. */
    latestVersion: string;
}

/**
 * Detailed metadata extracted from a .nuspec file.
 */
export interface PackageMetadata {
    /** The NuGet package identifier. */
    id: string;
    /** The specific version of this package. */
    version: string;
    /** Comma-separated list of package authors. */
    authors: string;
    /** Human-readable description of the package. */
    description: string;
    /** Space-separated tags/keywords for the package. */
    tags: string;
    /** Dependencies required by this package. */
    dependencies: PackageDependency[];
}

/**
 * A single dependency entry from a .nuspec file.
 */
export interface PackageDependency {
    /** The dependency package identifier. */
    id: string;
    /** The version or version range required. */
    version: string;
    /** The target framework this dependency applies to (e.g., "net8.0"). */
    targetFramework: string;
}

/**
 * Reads the local NuGet global packages cache to provide offline package browsing,
 * search, and metadata extraction.
 *
 * @example
 * ```typescript
 * const reader = new NuGetCacheReader();
 * const packages = await reader.listCachedPackages();
 * const meta = await reader.getPackageMetadata('Newtonsoft.Json');
 * ```
 */
export class NuGetCacheReader {
    private readonly xmlParser: XMLParser;
    private readonly outputChannel: vscode.OutputChannel;

    constructor(outputChannel?: vscode.OutputChannel) {
        this.outputChannel = outputChannel || vscode.window.createOutputChannel('Peras .NET Dev Kit');
        this.xmlParser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
            isArray: (name: string) => {
                // Ensure dependency and group elements are always arrays
                return name === 'dependency' || name === 'group';
            },
        });
    }

    /**
     * Returns the path to the NuGet global packages folder.
     *
     * Resolution order:
     * 1. User-configured override via `peras.nuget.globalPackagesFolder`
     * 2. NUGET_PACKAGES environment variable
     * 3. Default: `~/.nuget/packages`
     *
     * @returns The absolute path to the global packages folder.
     */
    public getGlobalPackagesFolder(): string {
        // 1. Check user configuration override
        const config = vscode.workspace.getConfiguration('peras.nuget');
        const configuredPath = config.get<string>('globalPackagesFolder', '');
        if (configuredPath && configuredPath.trim().length > 0) {
            return path.resolve(configuredPath.trim());
        }

        // 2. Check NUGET_PACKAGES environment variable
        const envPath = process.env['NUGET_PACKAGES'];
        if (envPath && envPath.trim().length > 0) {
            return path.resolve(envPath.trim());
        }

        // 3. Default location: ~/.nuget/packages
        const homeDir = process.env['USERPROFILE'] || process.env['HOME'] || '';
        return path.join(homeDir, '.nuget', 'packages');
    }

    /**
     * Scans the global packages folder and returns summary information
     * for every cached package.
     *
     * Each top-level directory inside the packages folder is treated as a
     * package, and each subdirectory within it is treated as a version.
     *
     * @returns An array of cached package summaries, sorted by package ID.
     */
    public async listCachedPackages(): Promise<CachedPackageInfo[]> {
        const packagesFolder = this.getGlobalPackagesFolder();
        const packages: CachedPackageInfo[] = [];

        try {
            if (!fs.existsSync(packagesFolder)) {
                this.outputChannel.appendLine(`NuGet packages folder not found: ${packagesFolder}`);
                return [];
            }

            const entries = await fs.promises.readdir(packagesFolder, { withFileTypes: true });

            for (const entry of entries) {
                if (!entry.isDirectory()) {
                    continue;
                }

                try {
                    const versions = await this.getPackageVersions(entry.name);
                    if (versions.length > 0) {
                        packages.push({
                            id: entry.name,
                            versions,
                            latestVersion: versions[versions.length - 1],
                        });
                    }
                } catch (err) {
                    // Skip packages whose version directories can't be read
                    this.outputChannel.appendLine(`Warning: Could not read versions for package "${entry.name}": ${err}`);
                }
            }
        } catch (err) {
            this.outputChannel.appendLine(`Error listing cached packages: ${err}`);
        }

        return packages.sort((a, b) => a.id.localeCompare(b.id, undefined, { sensitivity: 'base' }));
    }

    /**
     * Reads the .nuspec file for a specific package and version from the cache
     * and returns parsed metadata.
     *
     * If no version is specified, the latest (highest) cached version is used.
     *
     * @param packageId - The NuGet package identifier.
     * @param version - Optional specific version. Defaults to the latest cached version.
     * @returns Parsed package metadata, or `undefined` if not found.
     */
    public async getPackageMetadata(packageId: string, version?: string): Promise<PackageMetadata | undefined> {
        const packagesFolder = this.getGlobalPackagesFolder();

        try {
            // Resolve version if not provided
            let targetVersion = version;
            if (!targetVersion) {
                const versions = await this.getPackageVersions(packageId);
                if (versions.length === 0) {
                    return undefined;
                }
                targetVersion = versions[versions.length - 1];
            }

            // Build path to .nuspec: {packages}/{id}/{version}/{id}.nuspec
            const nuspecPath = path.join(
                packagesFolder,
                packageId.toLowerCase(),
                targetVersion,
                `${packageId.toLowerCase()}.nuspec`
            );

            if (!fs.existsSync(nuspecPath)) {
                this.outputChannel.appendLine(`Nuspec not found: ${nuspecPath}`);
                return undefined;
            }

            const xmlContent = await fs.promises.readFile(nuspecPath, 'utf-8');
            return this.parseNuspec(xmlContent);
        } catch (err) {
            this.outputChannel.appendLine(`Error reading metadata for "${packageId}": ${err}`);
            return undefined;
        }
    }

    /**
     * Lists all cached versions for a given package, sorted in ascending
     * semver-like order.
     *
     * @param packageId - The NuGet package identifier.
     * @returns Array of version strings, sorted ascending.
     */
    public async getPackageVersions(packageId: string): Promise<string[]> {
        const packagesFolder = this.getGlobalPackagesFolder();
        const packageDir = path.join(packagesFolder, packageId.toLowerCase());

        try {
            if (!fs.existsSync(packageDir)) {
                return [];
            }

            const entries = await fs.promises.readdir(packageDir, { withFileTypes: true });
            const versions = entries
                .filter(entry => entry.isDirectory())
                .map(entry => entry.name)
                .sort(this.compareVersions.bind(this));

            return versions;
        } catch (err) {
            this.outputChannel.appendLine(`Error listing versions for "${packageId}": ${err}`);
            return [];
        }
    }

    /**
     * Searches cached packages by name using a case-insensitive substring match.
     *
     * @param query - The search query string.
     * @returns Matching cached package summaries.
     */
    public async searchCachedPackages(query: string): Promise<CachedPackageInfo[]> {
        if (!query || query.trim().length === 0) {
            return this.listCachedPackages();
        }

        const allPackages = await this.listCachedPackages();
        const lowerQuery = query.toLowerCase().trim();

        return allPackages.filter(pkg =>
            pkg.id.toLowerCase().includes(lowerQuery)
        );
    }

    /**
     * Parses a .nuspec XML string into a {@link PackageMetadata} object.
     *
     * @param xmlContent - Raw XML content of the .nuspec file.
     * @returns Parsed package metadata.
     */
    private parseNuspec(xmlContent: string): PackageMetadata {
        const parsed = this.xmlParser.parse(xmlContent);
        const metadata = parsed?.package?.metadata;

        if (!metadata) {
            throw new Error('Invalid .nuspec: missing <package><metadata> element');
        }

        const dependencies = this.extractDependencies(metadata.dependencies);

        return {
            id: this.safeString(metadata.id),
            version: this.safeString(metadata.version),
            authors: this.safeString(metadata.authors),
            description: this.safeString(metadata.description),
            tags: this.safeString(metadata.tags),
            dependencies,
        };
    }

    /**
     * Extracts dependency information from the parsed .nuspec dependencies element.
     *
     * Handles both flat dependency lists and framework-grouped dependency lists:
     *
     * Flat:
     * ```xml
     * <dependencies>
     *   <dependency id="..." version="..." />
     * </dependencies>
     * ```
     *
     * Grouped:
     * ```xml
     * <dependencies>
     *   <group targetFramework=".NETStandard2.0">
     *     <dependency id="..." version="..." />
     *   </group>
     * </dependencies>
     * ```
     */
    private extractDependencies(dependenciesNode: unknown): PackageDependency[] {
        const deps: PackageDependency[] = [];

        if (!dependenciesNode || typeof dependenciesNode !== 'object') {
            return deps;
        }

        const depsObj = dependenciesNode as Record<string, unknown>;

        // Handle grouped dependencies: <group targetFramework="...">
        if (depsObj.group) {
            const groups = Array.isArray(depsObj.group) ? depsObj.group : [depsObj.group];
            for (const group of groups) {
                const groupObj = group as Record<string, unknown>;
                const targetFramework = this.safeString((groupObj as Record<string, string>)['@_targetFramework'] ?? '');
                const groupDeps = groupObj.dependency;
                if (groupDeps) {
                    const depArray = Array.isArray(groupDeps) ? groupDeps : [groupDeps];
                    for (const dep of depArray) {
                        const depObj = dep as Record<string, string>;
                        deps.push({
                            id: this.safeString(depObj['@_id'] ?? ''),
                            version: this.safeString(depObj['@_version'] ?? ''),
                            targetFramework,
                        });
                    }
                }
            }
        }

        // Handle flat dependencies: <dependency id="..." version="..." />
        if (depsObj.dependency) {
            const depArray = Array.isArray(depsObj.dependency) ? depsObj.dependency : [depsObj.dependency];
            for (const dep of depArray) {
                const depObj = dep as Record<string, string>;
                deps.push({
                    id: this.safeString(depObj['@_id'] ?? ''),
                    version: this.safeString(depObj['@_version'] ?? ''),
                    targetFramework: '',
                });
            }
        }

        return deps;
    }

    /**
     * Safely converts a value to a string, handling undefined/null and
     * non-string types gracefully.
     */
    private safeString(value: unknown): string {
        if (value === undefined || value === null) {
            return '';
        }
        return String(value);
    }

    /**
     * Compares two version strings for sorting.
     * Splits on '.' and '-' and compares each segment numerically where possible.
     */
    private compareVersions(a: string, b: string): number {
        const partsA = a.split(/[.\-]/);
        const partsB = b.split(/[.\-]/);
        const maxLen = Math.max(partsA.length, partsB.length);

        for (let i = 0; i < maxLen; i++) {
            const segA = partsA[i] ?? '';
            const segB = partsB[i] ?? '';

            const numA = parseInt(segA, 10);
            const numB = parseInt(segB, 10);

            if (!isNaN(numA) && !isNaN(numB)) {
                if (numA !== numB) {
                    return numA - numB;
                }
            } else {
                const cmp = segA.localeCompare(segB);
                if (cmp !== 0) {
                    return cmp;
                }
            }
        }

        return 0;
    }
}
