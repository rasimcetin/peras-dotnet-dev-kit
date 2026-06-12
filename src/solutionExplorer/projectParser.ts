/**
 * @module projectParser
 * Parser for .NET project (.csproj) XML files.
 *
 * Uses `fast-xml-parser` to parse SDK-style .csproj files and extract
 * metadata such as target framework, output type, NuGet package references,
 * project references, and auto-detected project type.
 */

import * as fs from 'fs';
import * as path from 'path';
import { XMLParser } from 'fast-xml-parser';

// ─── Interfaces ──────────────────────────────────────────────────────────────

/** Recognised .NET project types. */
export type ProjectType =
    | 'console'
    | 'library'
    | 'web'
    | 'blazor'
    | 'maui'
    | 'wpf'
    | 'winforms'
    | 'test'
    | 'worker'
    | 'unknown';

/** A NuGet PackageReference entry. */
export interface PackageReference {
    /** NuGet package identifier. */
    name: string;
    /** Version or version range string. */
    version: string;
}

/** A ProjectReference entry. */
export interface ProjectReference {
    /** Relative path as specified in the .csproj. */
    path: string;
    /** Fully resolved absolute path to the referenced .csproj. */
    absolutePath: string;
}

/**
 * Complete parsed representation of a .csproj file.
 */
export interface ProjectData {
    /** Absolute path to the .csproj file. */
    path: string;

    /** SDK attribute value (e.g., "Microsoft.NET.Sdk.Web"). */
    sdk: string;

    /**
     * Primary target framework moniker.
     * For multi-targeting projects this is the first framework listed.
     */
    targetFramework: string;

    /**
     * All target framework monikers when multi-targeting.
     * For single-targeting projects this contains one element.
     */
    targetFrameworks: string[];

    /** Build output type (e.g., "Exe", "Library", "WinExe"). */
    outputType: string;

    /** Root namespace for generated code. */
    rootNamespace: string;

    /** Whether `<Nullable>enable</Nullable>` is set. */
    nullable: boolean;

    /** Whether `<ImplicitUsings>enable</ImplicitUsings>` is set. */
    implicitUsings: boolean;

    /** NuGet package references declared in the project. */
    packageReferences: PackageReference[];

    /** Project-to-project references declared in the project. */
    projectReferences: ProjectReference[];

    /** Auto-detected project type based on SDK and MSBuild properties. */
    projectType: ProjectType;

    /**
     * All MSBuild properties found in PropertyGroup elements.
     * Useful for accessing properties not covered by typed fields.
     */
    properties: Record<string, string>;
}

// ─── Parser Class ────────────────────────────────────────────────────────────

/**
 * Parses .NET SDK-style .csproj files to extract project metadata,
 * package references, project references, and auto-detect project type.
 *
 * @example
 * ```typescript
 * const data = await ProjectParser.parse('/path/to/MyApp.csproj');
 * console.log(data.targetFramework); // 'net8.0'
 * console.log(data.projectType);     // 'web'
 * ```
 */
export class ProjectParser {
    /** Shared XML parser instance configured for .csproj parsing. */
    private static readonly xmlParser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        // Ensure single-element arrays stay as arrays
        isArray: (name: string) => {
            return [
                'PropertyGroup',
                'ItemGroup',
                'PackageReference',
                'ProjectReference',
            ].includes(name);
        },
        // Parse text content as trimmed strings
        trimValues: true,
    });

    /**
     * Parses a .csproj file at the given path and returns structured project data.
     *
     * @param csprojPath - Absolute path to the .csproj file
     * @returns Fully populated ProjectData
     * @throws Error if the file cannot be read or parsed
     */
    public static async parse(csprojPath: string): Promise<ProjectData> {
        const absolutePath = path.resolve(csprojPath);
        const projectDir = path.dirname(absolutePath);

        const xmlContent = await fs.promises.readFile(absolutePath, 'utf-8');
        const parsed = this.xmlParser.parse(xmlContent);
        const project = parsed?.Project;

        if (!project) {
            throw new Error(`Invalid .csproj file: no <Project> root element found in ${absolutePath}`);
        }

        // ── Extract SDK ─────────────────────────────────────
        const sdk = this.extractSdk(project);

        // ── Merge all PropertyGroup elements ────────────────
        const properties = this.mergePropertyGroups(project);

        // ── Target Framework(s) ─────────────────────────────
        const { targetFramework, targetFrameworks } = this.parseTargetFrameworks(properties);

        // ── Basic properties ────────────────────────────────
        const outputType = properties['OutputType'] ?? '';
        const rootNamespace = properties['RootNamespace'] ?? '';
        const nullable = this.isEnabled(properties['Nullable']);
        const implicitUsings = this.isEnabled(properties['ImplicitUsings']);

        // ── References ──────────────────────────────────────
        const packageReferences = this.parsePackageReferences(project, properties);
        const projectReferences = this.parseProjectReferences(project, projectDir);

        // ── Project type detection ──────────────────────────
        const projectType = this.detectProjectType(sdk, properties, packageReferences);

        return {
            path: absolutePath,
            sdk,
            targetFramework,
            targetFrameworks,
            outputType,
            rootNamespace,
            nullable,
            implicitUsings,
            packageReferences,
            projectReferences,
            projectType,
            properties,
        };
    }

    // ── Private helpers ──────────────────────────────────────────────────────

    /**
     * Extracts the SDK attribute from the Project element.
     * Handles both attribute form `<Project Sdk="...">` and nested `<Sdk>` element.
     */
    private static extractSdk(project: Record<string, unknown>): string {
        // Attribute form: <Project Sdk="Microsoft.NET.Sdk">
        if (typeof project['@_Sdk'] === 'string') {
            return project['@_Sdk'];
        }
        // Nested element form: <Sdk Name="Microsoft.NET.Sdk" />
        const sdkElement = project['Sdk'];
        if (sdkElement && typeof sdkElement === 'object' && sdkElement !== null) {
            const sdkObj = sdkElement as Record<string, unknown>;
            if (typeof sdkObj['@_Name'] === 'string') {
                return sdkObj['@_Name'];
            }
        }
        if (typeof sdkElement === 'string') {
            return sdkElement;
        }
        return '';
    }

    /**
     * Merges all `<PropertyGroup>` elements into a single flat dictionary.
     * Later declarations overwrite earlier ones (matching MSBuild behaviour).
     */
    private static mergePropertyGroups(project: Record<string, unknown>): Record<string, string> {
        const properties: Record<string, string> = {};
        const groups = project['PropertyGroup'];

        if (!groups) {
            return properties;
        }

        const groupArray = Array.isArray(groups) ? groups : [groups];

        for (const group of groupArray) {
            if (typeof group !== 'object' || group === null) {
                continue;
            }
            for (const [key, value] of Object.entries(group as Record<string, unknown>)) {
                // Skip XML attributes (e.g., Condition)
                if (key.startsWith('@_')) {
                    continue;
                }
                if (value !== undefined && value !== null) {
                    properties[key] = String(value).trim();
                }
            }
        }

        return properties;
    }

    /**
     * Resolves TargetFramework / TargetFrameworks from merged properties.
     * Supports both `<TargetFramework>net8.0</TargetFramework>` (single)
     * and `<TargetFrameworks>net8.0;net9.0</TargetFrameworks>` (multi).
     */
    private static parseTargetFrameworks(properties: Record<string, string>): {
        targetFramework: string;
        targetFrameworks: string[];
    } {
        const single = properties['TargetFramework'] ?? '';
        const multi = properties['TargetFrameworks'] ?? '';

        if (multi) {
            const frameworks = multi
                .split(';')
                .map(f => f.trim())
                .filter(f => f.length > 0);
            return {
                targetFramework: frameworks[0] ?? '',
                targetFrameworks: frameworks,
            };
        }

        return {
            targetFramework: single,
            targetFrameworks: single ? [single] : [],
        };
    }

    /**
     * Extracts all `<PackageReference>` elements from ItemGroup sections.
     *
     * Handles both attribute-style version:
     *   `<PackageReference Include="Foo" Version="1.0" />`
     * and child-element-style version:
     *   `<PackageReference Include="Foo"><Version>1.0</Version></PackageReference>`
     *
     * Also supports Central Package Management where versions may come from
     * Directory.Packages.props (version will be empty string in that case).
     */
    private static parsePackageReferences(
        project: Record<string, unknown>,
        properties: Record<string, string>,
    ): PackageReference[] {
        const references: PackageReference[] = [];
        const itemGroups = project['ItemGroup'];
        if (!itemGroups) {
            return references;
        }

        const groupArray = Array.isArray(itemGroups) ? itemGroups : [itemGroups];

        for (const group of groupArray) {
            if (typeof group !== 'object' || group === null) {
                continue;
            }
            const groupObj = group as Record<string, unknown>;
            const pkgRefs = groupObj['PackageReference'];
            if (!pkgRefs) {
                continue;
            }

            const refArray = Array.isArray(pkgRefs) ? pkgRefs : [pkgRefs];

            for (const ref of refArray) {
                if (typeof ref !== 'object' || ref === null) {
                    continue;
                }
                const refObj = ref as Record<string, unknown>;
                const name = (refObj['@_Include'] as string) ?? '';
                // Version can be an attribute or a child element
                const version =
                    (refObj['@_Version'] as string) ??
                    (refObj['Version'] as string) ??
                    '';

                if (name) {
                    references.push({ name: name.trim(), version: version.trim() });
                }
            }
        }

        return references;
    }

    /**
     * Extracts all `<ProjectReference>` elements from ItemGroup sections.
     */
    private static parseProjectReferences(
        project: Record<string, unknown>,
        projectDir: string,
    ): ProjectReference[] {
        const references: ProjectReference[] = [];
        const itemGroups = project['ItemGroup'];
        if (!itemGroups) {
            return references;
        }

        const groupArray = Array.isArray(itemGroups) ? itemGroups : [itemGroups];

        for (const group of groupArray) {
            if (typeof group !== 'object' || group === null) {
                continue;
            }
            const groupObj = group as Record<string, unknown>;
            const projRefs = groupObj['ProjectReference'];
            if (!projRefs) {
                continue;
            }

            const refArray = Array.isArray(projRefs) ? projRefs : [projRefs];

            for (const ref of refArray) {
                if (typeof ref !== 'object' || ref === null) {
                    continue;
                }
                const refObj = ref as Record<string, unknown>;
                const includePath = (refObj['@_Include'] as string) ?? '';
                if (includePath) {
                    const normalised = includePath.replace(/\\/g, path.sep);
                    const absolutePath = path.resolve(projectDir, normalised);
                    references.push({
                        path: normalised,
                        absolutePath,
                    });
                }
            }
        }

        return references;
    }

    /**
     * Auto-detects the project type from the SDK attribute, MSBuild properties,
     * and known test-framework NuGet packages.
     *
     * Detection priority:
     *  1. Explicit SDK values (Web, Blazor WASM, Razor, Worker)
     *  2. MAUI properties (`UseMaui`)
     *  3. WPF properties (`UseWPF`)
     *  4. WinForms properties (`UseWindowsForms`)
     *  5. Test framework packages (xUnit, NUnit, MSTest)
     *  6. OutputType (Exe → console, otherwise library)
     */
    private static detectProjectType(
        sdk: string,
        properties: Record<string, string>,
        packageReferences: PackageReference[],
    ): ProjectType {
        const sdkLower = sdk.toLowerCase();

        // Blazor WebAssembly has a dedicated SDK
        if (sdkLower === 'microsoft.net.sdk.blazorwebassembly') {
            return 'blazor';
        }

        // Razor SDK (used by Razor class libraries)
        if (sdkLower === 'microsoft.net.sdk.razor') {
            return 'blazor';
        }

        // Worker Service SDK
        if (sdkLower === 'microsoft.net.sdk.worker') {
            return 'worker';
        }

        // Web SDK covers ASP.NET Core, Blazor Server, Minimal APIs
        if (sdkLower === 'microsoft.net.sdk.web') {
            // Check if it's Blazor Server by looking for Blazor-related packages
            const hasBlazorPkg = packageReferences.some(
                p => p.name.toLowerCase().includes('blazor'),
            );
            return hasBlazorPkg ? 'blazor' : 'web';
        }

        // MAUI projects use the MAUI SDK or set <UseMaui>true</UseMaui>
        if (
            sdkLower === 'microsoft.maui.sdk' ||
            sdkLower.includes('maui') ||
            this.isEnabled(properties['UseMaui'])
        ) {
            return 'maui';
        }

        // WPF projects set <UseWPF>true</UseWPF>
        if (this.isEnabled(properties['UseWPF'])) {
            return 'wpf';
        }

        // WinForms projects set <UseWindowsForms>true</UseWindowsForms>
        if (this.isEnabled(properties['UseWindowsForms'])) {
            return 'winforms';
        }

        // Detect test projects by common test framework packages
        const testPackages = [
            'microsoft.net.test.sdk',
            'xunit',
            'xunit.runner.visualstudio',
            'nunit',
            'nunit3testadapter',
            'mstest.testadapter',
            'mstest.testframework',
            'microsoft.testplatform',
            'coverlet.collector',
        ];
        const packageNamesLower = packageReferences.map(p => p.name.toLowerCase());
        const isTestProject = testPackages.some(tp => packageNamesLower.includes(tp));
        if (isTestProject) {
            return 'test';
        }

        // Also detect test by property <IsTestProject>true</IsTestProject>
        if (this.isEnabled(properties['IsTestProject'])) {
            return 'test';
        }

        // Distinguish console apps from libraries by OutputType
        const outputType = (properties['OutputType'] ?? '').toLowerCase();
        if (outputType === 'exe' || outputType === 'winexe') {
            return 'console';
        }

        // Default to library for class libraries (OutputType unset or "Library")
        if (sdkLower === 'microsoft.net.sdk') {
            return outputType === '' || outputType === 'library' ? 'library' : 'console';
        }

        return 'unknown';
    }

    /**
     * Checks if an MSBuild property value represents "enabled".
     * MSBuild uses `enable`, `true`, or `yes` as truthy values.
     */
    private static isEnabled(value: string | undefined): boolean {
        if (!value) {
            return false;
        }
        const lower = value.toLowerCase().trim();
        return lower === 'enable' || lower === 'true' || lower === 'yes';
    }
}
