/**
 * @module solutionParser
 * Parser for Visual Studio Solution (.sln) files.
 *
 * The .sln file format is a plain-text format with line-based records.
 * This parser extracts project entries, solution configurations,
 * and nested project relationships (solution folder hierarchy).
 */

import * as fs from 'fs';
import * as path from 'path';
import { XMLParser } from 'fast-xml-parser';

// ─── Known Project Type GUIDs ────────────────────────────────────────────────

/** C# project (legacy / non-SDK style). */
const CSHARP_PROJECT_TYPE_GUID = '{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}';

/** C# project (SDK-style). */
const CSHARP_SDK_PROJECT_TYPE_GUID = '{9A19103F-16F7-4668-BE54-9A1E7A4F7556}';

/** Virtual Solution Folder (not a real project on disk). */
const SOLUTION_FOLDER_TYPE_GUID = '{2150E333-8FDC-42A3-9474-1A3956D46DE8}';

// ─── Interfaces ──────────────────────────────────────────────────────────────

/**
 * Parsed representation of a single project entry in a .sln file.
 */
export interface SolutionProjectEntry {
    /** Display name of the project as listed in the .sln file. */
    name: string;

    /** Relative path from the solution directory to the project file. */
    relativePath: string;

    /** Fully resolved absolute path to the project file. */
    absolutePath: string;

    /** Unique GUID identifying this project within the solution. */
    guid: string;

    /** Project type GUID indicating what kind of project this is. */
    typeGuid: string;

    /** Whether this entry represents a virtual solution folder. */
    isSolutionFolder: boolean;
}

/**
 * Complete parsed data from a .sln file.
 */
export interface SolutionData {
    /** Absolute path to the .sln file itself. */
    path: string;

    /** All project entries found in the solution. */
    projects: SolutionProjectEntry[];

    /** Solution-level configuration names (e.g., "Debug|Any CPU"). */
    configurations: string[];

    /**
     * Mapping of child project GUID → parent project GUID.
     * Encodes the nesting hierarchy defined in NestedProjects sections.
     */
    nestedProjects: Map<string, string>;
}

// ─── Regular Expressions ─────────────────────────────────────────────────────

/**
 * Matches a Project declaration line in a .sln file.
 *
 * Example:
 * ```
 * Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "MyApp", "MyApp\MyApp.csproj", "{A1B2C3D4-...}"
 * ```
 *
 * Capture groups:
 *   1: Type GUID (with braces)
 *   2: Project name
 *   3: Relative path
 *   4: Project GUID (with braces)
 */
const PROJECT_LINE_REGEX = /^Project\("(\{[A-F0-9-]+\})"\)\s*=\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*"(\{[A-F0-9-]+\})"/i;

/**
 * Matches a configuration entry in the SolutionConfigurationPlatforms section.
 *
 * Example:
 * ```
 *     Debug|Any CPU = Debug|Any CPU
 * ```
 *
 * Capture group 1: The left-hand side configuration string.
 */
const CONFIG_LINE_REGEX = /^\s+(.+?)\s*=\s*.+$/;

/**
 * Matches a NestedProjects entry.
 *
 * Example:
 * ```
 *     {CHILD-GUID} = {PARENT-GUID}
 * ```
 *
 * Capture groups:
 *   1: Child GUID (with braces)
 *   2: Parent GUID (with braces)
 */
const NESTED_PROJECT_REGEX = /^\s+(\{[A-F0-9-]+\})\s*=\s*(\{[A-F0-9-]+\})\s*$/i;

/**
 * Matches a GlobalSection header to identify which section we're in.
 *
 * Example:
 * ```
 *   GlobalSection(SolutionConfigurationPlatforms) = preSolution
 * ```
 *
 * Capture group 1: Section name.
 */
const GLOBAL_SECTION_HEADER_REGEX = /^\s*GlobalSection\((\w+)\)\s*=\s*\w+\s*$/;

/**
 * Matches the end of a GlobalSection.
 */
const GLOBAL_SECTION_END_REGEX = /^\s*EndGlobalSection\s*$/;

// ─── Parser Class ────────────────────────────────────────────────────────────

/**
 * Parses Visual Studio Solution (.sln) files to extract project entries,
 * build configurations, and solution folder nesting relationships.
 *
 * @example
 * ```typescript
 * const data = await SolutionParser.parse('/path/to/MySolution.sln');
 * console.log(data.projects.map(p => p.name));
 * console.log(data.configurations);
 * ```
 */
export class SolutionParser {
    /**
     * Parses a .sln file at the given path.
     *
     * @param slnPath - Absolute path to the .sln file
     * @returns Parsed solution data including projects, configurations, and nesting
     * @throws Error if the file cannot be read
     */
    public static async parse(slnPath: string): Promise<SolutionData> {
        const absoluteSlnPath = path.resolve(slnPath);
        const slnDir = path.dirname(absoluteSlnPath);

        const content = await fs.promises.readFile(absoluteSlnPath, 'utf-8');

        if (absoluteSlnPath.toLowerCase().endsWith('.slnx')) {
            const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
            const jsonObj = parser.parse(content);

            const projects: SolutionProjectEntry[] = [];
            const configurations: string[] = ['Debug|Any CPU', 'Release|Any CPU'];
            const nestedProjects = new Map<string, string>();

            const parseFolderOrProject = (node: any, parentFolderGuid?: string) => {
                if (!node) return;

                // Handle Project elements
                const processProject = (proj: any) => {
                    const relativePath = proj['@_Path'];
                    if (relativePath) {
                        const normalisedRelative = relativePath.replace(/\\/g, path.sep);
                        const absolutePath = path.resolve(slnDir, normalisedRelative);
                        const name = path.basename(normalisedRelative, path.extname(normalisedRelative));
                        const hash = Buffer.from(normalisedRelative).toString('hex').padEnd(32, '0').slice(0, 32).toUpperCase();
                        const guid = '{' + hash.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5') + '}';
                        
                        projects.push({
                            name,
                            relativePath: normalisedRelative,
                            absolutePath,
                            guid,
                            typeGuid: CSHARP_SDK_PROJECT_TYPE_GUID,
                            isSolutionFolder: false
                        });

                        if (parentFolderGuid) {
                            nestedProjects.set(guid, parentFolderGuid);
                        }
                    }
                };

                // Handle Folder elements
                const processFolder = (folder: any) => {
                    const folderName = folder['@_Name'];
                    if (folderName) {
                        const name = folderName.replace(/\//g, '');
                        const hash = Buffer.from(folderName).toString('hex').padEnd(32, '0').slice(0, 32).toUpperCase();
                        const guid = '{' + hash.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5') + '}';
                        
                        projects.push({
                            name,
                            relativePath: name,
                            absolutePath: '',
                            guid,
                            typeGuid: SOLUTION_FOLDER_TYPE_GUID,
                            isSolutionFolder: true
                        });

                        if (parentFolderGuid) {
                            nestedProjects.set(guid, parentFolderGuid);
                        }

                        if (folder.Project) {
                            if (Array.isArray(folder.Project)) {
                                folder.Project.forEach(processProject);
                            } else {
                                processProject(folder.Project);
                            }
                        }
                        if (folder.Folder) {
                            if (Array.isArray(folder.Folder)) {
                                folder.Folder.forEach((f: any) => parseFolderOrProject(f, guid));
                            } else {
                                parseFolderOrProject(folder.Folder, guid);
                            }
                        }
                    }
                };

                if (node.Project) {
                    if (Array.isArray(node.Project)) {
                        node.Project.forEach(processProject);
                    } else {
                        processProject(node.Project);
                    }
                }
                if (node.Folder) {
                    if (Array.isArray(node.Folder)) {
                        node.Folder.forEach(processFolder);
                    } else {
                        processFolder(node.Folder);
                    }
                }
            };

            if (jsonObj && jsonObj.Solution) {
                parseFolderOrProject(jsonObj.Solution);
            }

            return {
                path: absoluteSlnPath,
                projects,
                configurations,
                nestedProjects
            };
        }

        const lines = content.split(/\r?\n/);

        const projects: SolutionProjectEntry[] = [];
        const configurations: string[] = [];
        const nestedProjects = new Map<string, string>();

        let currentSection: string | null = null;

        for (const line of lines) {
            // ── Project entries ──────────────────────────────────
            const projectMatch = PROJECT_LINE_REGEX.exec(line);
            if (projectMatch) {
                const typeGuid = projectMatch[1].toUpperCase();
                const name = projectMatch[2];
                const relativePath = projectMatch[3];
                const guid = projectMatch[4].toUpperCase();

                const isSolutionFolder =
                    typeGuid === SOLUTION_FOLDER_TYPE_GUID.toUpperCase();

                // Normalise path separators for cross-platform support
                const normalisedRelative = relativePath.replace(/\\/g, path.sep);
                const absolutePath = path.resolve(slnDir, normalisedRelative);

                projects.push({
                    name,
                    relativePath: normalisedRelative,
                    absolutePath,
                    guid,
                    typeGuid,
                    isSolutionFolder,
                });
                continue;
            }

            // ── GlobalSection boundaries ────────────────────────
            const sectionStart = GLOBAL_SECTION_HEADER_REGEX.exec(line);
            if (sectionStart) {
                currentSection = sectionStart[1];
                continue;
            }

            if (GLOBAL_SECTION_END_REGEX.test(line)) {
                currentSection = null;
                continue;
            }

            // ── Section-specific parsing ────────────────────────
            if (currentSection === 'SolutionConfigurationPlatforms') {
                const configMatch = CONFIG_LINE_REGEX.exec(line);
                if (configMatch) {
                    const config = configMatch[1].trim();
                    // Avoid duplicates (left and right side are typically identical)
                    if (!configurations.includes(config)) {
                        configurations.push(config);
                    }
                }
                continue;
            }

            if (currentSection === 'NestedProjects') {
                const nestedMatch = NESTED_PROJECT_REGEX.exec(line);
                if (nestedMatch) {
                    const childGuid = nestedMatch[1].toUpperCase();
                    const parentGuid = nestedMatch[2].toUpperCase();
                    nestedProjects.set(childGuid, parentGuid);
                }
                continue;
            }
        }

        return {
            path: absoluteSlnPath,
            projects,
            configurations,
            nestedProjects,
        };
    }

    /**
     * Checks whether a project type GUID represents a C# project
     * (either legacy or SDK-style).
     *
     * @param typeGuid - The project type GUID to check
     * @returns `true` if the GUID corresponds to a C# project
     */
    public static isCSharpProject(typeGuid: string): boolean {
        const upper = typeGuid.toUpperCase();
        return (
            upper === CSHARP_PROJECT_TYPE_GUID.toUpperCase() ||
            upper === CSHARP_SDK_PROJECT_TYPE_GUID.toUpperCase()
        );
    }

    /**
     * Checks whether a project type GUID represents a solution folder.
     *
     * @param typeGuid - The project type GUID to check
     * @returns `true` if the GUID corresponds to a solution folder
     */
    public static isSolutionFolder(typeGuid: string): boolean {
        return typeGuid.toUpperCase() === SOLUTION_FOLDER_TYPE_GUID.toUpperCase();
    }
}
