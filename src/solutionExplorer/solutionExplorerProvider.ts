/**
 * @module solutionExplorerProvider
 * Main TreeView data provider for the Peras Solution Explorer.
 *
 * Implements `vscode.TreeDataProvider` to render .NET solution/project
 * hierarchies in a VS Code sidebar tree view. Supports:
 * - Loading .sln files with nested solution folder support
 * - Loading standalone .csproj files
 * - Auto-detection of .sln/.csproj in the workspace
 * - File system tree building with smart exclusions
 * - File watchers for auto-refresh on .sln/.csproj changes
 * - Startup project management
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

import { SolutionParser, SolutionData, SolutionProjectEntry } from './solutionParser';
import { ProjectParser, ProjectData } from './projectParser';
import {
    SolutionTreeItem,
    SolutionItem,
    ProjectItem,
    DependenciesItem,
    PackageReferenceItem,
    ProjectReferenceItem,
    FolderItem,
    FileItem,
    SolutionFolderItem,
} from './treeItems';

// ─── Constants ───────────────────────────────────────────────────────────────

/** Output channel name for logging. */
const OUTPUT_CHANNEL_NAME = 'Peras .NET Dev Kit';

/**
 * Directories to exclude when building the project file tree.
 * These are build outputs, VCS metadata, and tooling folders.
 */
const EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set([
    'bin',
    'obj',
    '.git',
    '.vs',
    '.vscode',
    '.idea',
    'node_modules',
    'packages',
    'TestResults',
    '.publish',
    'artifacts',
]);

/** File names to exclude from the file tree. */
const EXCLUDED_FILES: ReadonlySet<string> = new Set([
    '.DS_Store',
    'Thumbs.db',
    'desktop.ini',
]);

// ─── Provider Class ──────────────────────────────────────────────────────────

/**
 * TreeDataProvider that renders .NET solution and project hierarchies
 * in the VS Code Solution Explorer sidebar view.
 *
 * @example
 * ```typescript
 * const provider = new SolutionExplorerProvider(context);
 * vscode.window.createTreeView('perasSolutionExplorer', {
 *   treeDataProvider: provider,
 *   showCollapseAll: true,
 * });
 * await provider.autoDetect();
 * ```
 */
export class SolutionExplorerProvider implements vscode.TreeDataProvider<SolutionTreeItem> {
    // ── Events ───────────────────────────────────────────────────────────

    private readonly _onDidChangeTreeData = new vscode.EventEmitter<SolutionTreeItem | undefined | null>();

    /** Fired when the tree data changes and the view should refresh. */
    public readonly onDidChangeTreeData: vscode.Event<SolutionTreeItem | undefined | null> =
        this._onDidChangeTreeData.event;

    // ── State ────────────────────────────────────────────────────────────

    /** Parsed solution data (null if only standalone projects are loaded). */
    private solutionData: SolutionData | null = null;

    /** Cache of parsed project data, keyed by absolute .csproj path. */
    private projectDataCache: Map<string, ProjectData> = new Map();

    /** The ProjectItem currently marked as startup project. */
    private startupProjectItem: ProjectItem | undefined;

    /** All ProjectItems in the tree (for startup project lookups). */
    private projectItems: ProjectItem[] = [];

    /** Standalone project paths when no .sln is loaded. */
    private standaloneProjectPaths: string[] = [];

    /** File system watchers for auto-refresh. */
    private fileWatchers: vscode.FileSystemWatcher[] = [];

    /** Output channel for logging. */
    private outputChannel: vscode.OutputChannel;

    /** Extension context for managing subscriptions. */
    private readonly context: vscode.ExtensionContext;

    // ── Constructor ──────────────────────────────────────────────────────

    /**
     * Creates a new SolutionExplorerProvider.
     *
     * @param context - The VS Code extension context for lifecycle management
     */
    constructor(context: vscode.ExtensionContext, outputChannel?: vscode.OutputChannel) {
        this.context = context;
        this.outputChannel = outputChannel || vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME);
        if (!outputChannel) {
            context.subscriptions.push(this.outputChannel);
        }

        this.registerCommands();
    }

    // ── TreeDataProvider Implementation ──────────────────────────────────

    /**
     * Returns the tree item representation of an element.
     * Since our tree items are already vscode.TreeItem instances, this is identity.
     */
    public getTreeItem(element: SolutionTreeItem): vscode.TreeItem {
        return element;
    }

    /**
     * Returns the children of a tree element, or root elements if no element provided.
     *
     * Tree structure:
     * ```
     * Solution (.sln)
     * ├── Solution Folder (virtual)
     * │   └── Project (.csproj)
     * │       ├── Dependencies
     * │       │   ├── PackageReference (NuGet)
     * │       │   └── ProjectReference
     * │       ├── Folder/
     * │       │   └── File.cs
     * │       └── File.cs
     * └── Project (.csproj)
     *     └── ...
     * ```
     */
    public async getChildren(element?: SolutionTreeItem): Promise<SolutionTreeItem[]> {
        if (!element) {
            return this.getRootChildren();
        }

        if (element instanceof SolutionItem) {
            return this.getSolutionChildren(element);
        }

        if (element instanceof SolutionFolderItem) {
            return element.children ?? [];
        }

        if (element instanceof ProjectItem) {
            return this.getProjectChildren(element);
        }

        if (element instanceof DependenciesItem) {
            return element.children ?? [];
        }

        if (element instanceof FolderItem) {
            return this.getFolderChildren(element);
        }

        return [];
    }

    /**
     * Returns the parent of a tree element (for reveal support).
     */
    public getParent(element: SolutionTreeItem): SolutionTreeItem | undefined {
        return element.parent;
    }

    // ── Public API ───────────────────────────────────────────────────────

    /**
     * Loads and parses a .sln file, then refreshes the tree view.
     *
     * @param slnPath - Absolute path to the .sln file
     */
    public async loadSolution(slnPath: string): Promise<void> {
        try {
            this.log(`Loading solution: ${slnPath}`);
            this.solutionData = await SolutionParser.parse(slnPath);
            this.standaloneProjectPaths = [];
            this.projectDataCache.clear();
            this.projectItems = [];
            this.startupProjectItem = undefined;

            // Pre-parse all project files in the solution
            for (const entry of this.solutionData.projects) {
                if (!entry.isSolutionFolder) {
                    try {
                        const projectData = await ProjectParser.parse(entry.absolutePath);
                        this.projectDataCache.set(entry.absolutePath, projectData);
                    } catch (err) {
                        this.log(`Warning: Failed to parse project ${entry.absolutePath}: ${err}`);
                    }
                }
            }

            await vscode.commands.executeCommand('setContext', 'peras.hasSolution', true);
            this.setupFileWatchers();
            this.refresh();
            this.log(`Solution loaded: ${this.solutionData.projects.length} project(s) found`);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.log(`Error loading solution: ${message}`);
            vscode.window.showErrorMessage(`Failed to load solution: ${message}`);
        }
    }

    /**
     * Loads and parses a standalone .csproj file, then refreshes the tree view.
     *
     * @param csprojPath - Absolute path to the .csproj file
     */
    public async loadProject(csprojPath: string): Promise<void> {
        try {
            this.log(`Loading project: ${csprojPath}`);
            const absolutePath = path.resolve(csprojPath);

            if (!this.standaloneProjectPaths.includes(absolutePath)) {
                this.standaloneProjectPaths.push(absolutePath);
            }

            const projectData = await ProjectParser.parse(absolutePath);
            this.projectDataCache.set(absolutePath, projectData);

            await vscode.commands.executeCommand('setContext', 'peras.hasSolution', true);
            this.setupFileWatchers();
            this.refresh();
            this.log(`Project loaded: ${path.basename(csprojPath)}`);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.log(`Error loading project: ${message}`);
            vscode.window.showErrorMessage(`Failed to load project: ${message}`);
        }
    }

    /**
     * Auto-detects .sln or .csproj files in the current workspace.
     *
     * Detection strategy:
     *  1. Look for .sln files at workspace root (max depth 2)
     *  2. If multiple .sln files found, prompt user to choose
     *  3. If no .sln found, look for .csproj files
     *  4. If multiple .csproj files found, load all as standalone projects
     */
    public async autoDetect(): Promise<void> {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            this.log('No workspace folder open, skipping auto-detection');
            return;
        }

        this.log('Auto-detecting .NET solution/project files...');

        for (const folder of workspaceFolders) {
            const rootPath = folder.uri.fsPath;

            // Search for .sln and .slnx files
            const slnFiles = [
                ...await this.findFiles(rootPath, '**/*.sln', 2),
                ...await this.findFiles(rootPath, '**/*.slnx', 2)
            ];

            if (slnFiles.length === 1) {
                await this.loadSolution(slnFiles[0]);
                return;
            }

            if (slnFiles.length > 1) {
                // Let the user choose which solution to load
                const selected = await vscode.window.showQuickPick(
                    slnFiles.map(f => ({
                        label: path.basename(f),
                        description: path.relative(rootPath, f),
                        slnPath: f,
                    })),
                    {
                        placeHolder: 'Multiple solutions found. Select one to load:',
                        title: 'Peras .NET Dev Kit - Select Solution',
                    },
                );

                if (selected) {
                    await this.loadSolution(selected.slnPath);
                }
                return;
            }

            // No .sln found — look for .csproj files
            const csprojFiles = await this.findFiles(rootPath, '**/*.csproj', 3);

            if (csprojFiles.length > 0) {
                this.log(`Found ${csprojFiles.length} .csproj file(s) (no solution)`);
                for (const csprojFile of csprojFiles) {
                    await this.loadProject(csprojFile);
                }
                // Auto-set first project as startup
                if (this.projectItems.length > 0 && !this.startupProjectItem) {
                    this.setStartupProject(this.projectItems[0]);
                }
                return;
            }
        }

        this.log('No .NET solution or project files found');
    }

    /**
     * Forces a full refresh of the tree view.
     */
    public refresh(): void {
        this.projectItems = [];
        this._onDidChangeTreeData.fire(undefined);
    }

    /**
     * Sets a project as the startup project for run/debug commands.
     *
     * @param projectItem - The project to mark as startup
     */
    public setStartupProject(projectItem: ProjectItem): void {
        // Clear previous startup project
        if (this.startupProjectItem) {
            this.startupProjectItem.setStartup(false);
        }

        projectItem.setStartup(true);
        this.startupProjectItem = projectItem;

        this.log(`Startup project set to: ${projectItem.projectName}`);
        this.refresh();
    }

    /**
     * Returns the currently designated startup project, if any.
     */
    public getStartupProject(): ProjectItem | undefined {
        return this.startupProjectItem;
    }

    /**
     * Returns the path of the currently loaded solution, if any.
     */
    public getSolutionPath(): string | undefined {
        return this.solutionData?.path;
    }

    /**
     * Disposes all resources (file watchers, output channel).
     */
    public dispose(): void {
        this.disposeFileWatchers();
        this._onDidChangeTreeData.dispose();
    }

    // ── Private: Tree Building ───────────────────────────────────────────

    /**
     * Returns root-level tree items.
     * If a solution is loaded, returns a single SolutionItem.
     * If standalone projects, returns ProjectItems directly.
     */
    private async getRootChildren(): Promise<SolutionTreeItem[]> {
        if (this.solutionData) {
            const solutionName = path.basename(this.solutionData.path, '.sln');
            const solutionItem = new SolutionItem(solutionName, this.solutionData.path);
            return [solutionItem];
        }

        if (this.standaloneProjectPaths.length > 0) {
            const items: ProjectItem[] = [];
            for (const projectPath of this.standaloneProjectPaths) {
                const item = await this.createProjectItem(projectPath);
                if (item) {
                    items.push(item);
                }
            }
            return items;
        }

        return [];
    }

    /**
     * Returns children of a SolutionItem: solution folders and top-level projects.
     * Respects the NestedProjects hierarchy from the .sln file.
     */
    private async getSolutionChildren(solutionItem: SolutionItem): Promise<SolutionTreeItem[]> {
        if (!this.solutionData) {
            return [];
        }

        const { projects, nestedProjects } = this.solutionData;

        // Build a set of child GUIDs (projects nested under a folder)
        const nestedChildGuids = new Set(nestedProjects.keys());

        // Identify top-level entries (not nested under any folder)
        const topLevelEntries = projects.filter(p => !nestedChildGuids.has(p.guid));

        // Create a GUID → entry map for child resolution
        const guidToEntry = new Map<string, SolutionProjectEntry>();
        for (const entry of projects) {
            guidToEntry.set(entry.guid, entry);
        }

        // Build a GUID → children map for folders
        const folderChildren = new Map<string, SolutionProjectEntry[]>();
        for (const [childGuid, parentGuid] of nestedProjects) {
            const child = guidToEntry.get(childGuid);
            if (child) {
                const existing = folderChildren.get(parentGuid) ?? [];
                existing.push(child);
                folderChildren.set(parentGuid, existing);
            }
        }

        const result: SolutionTreeItem[] = [];

        for (const entry of topLevelEntries) {
            if (entry.isSolutionFolder) {
                const folderItem = await this.buildSolutionFolderTree(
                    entry,
                    folderChildren,
                    guidToEntry,
                    solutionItem,
                );
                result.push(folderItem);
            } else {
                const projectItem = await this.createProjectItem(entry.absolutePath);
                if (projectItem) {
                    projectItem.parent = solutionItem;
                    result.push(projectItem);
                }
            }
        }

        return result;
    }

    /**
     * Recursively builds a SolutionFolderItem with its nested projects/folders.
     */
    private async buildSolutionFolderTree(
        entry: SolutionProjectEntry,
        folderChildren: Map<string, SolutionProjectEntry[]>,
        guidToEntry: Map<string, SolutionProjectEntry>,
        parent: SolutionTreeItem,
    ): Promise<SolutionFolderItem> {
        const folderItem = new SolutionFolderItem(entry.name);
        folderItem.parent = parent;

        const children = folderChildren.get(entry.guid) ?? [];
        const childItems: SolutionTreeItem[] = [];

        for (const child of children) {
            if (child.isSolutionFolder) {
                const subFolder = await this.buildSolutionFolderTree(
                    child,
                    folderChildren,
                    guidToEntry,
                    folderItem,
                );
                childItems.push(subFolder);
            } else {
                const projectItem = await this.createProjectItem(child.absolutePath);
                if (projectItem) {
                    projectItem.parent = folderItem;
                    childItems.push(projectItem);
                }
            }
        }

        folderItem.children = childItems;
        return folderItem;
    }

    /**
     * Creates a ProjectItem from a .csproj path using cached or freshly parsed data.
     */
    private async createProjectItem(projectPath: string): Promise<ProjectItem | null> {
        try {
            let projectData = this.projectDataCache.get(projectPath);
            if (!projectData) {
                projectData = await ProjectParser.parse(projectPath);
                this.projectDataCache.set(projectPath, projectData);
            }

            const projectName = path.basename(projectPath, '.csproj');
            const isStartup = this.startupProjectItem?.projectPath === projectPath;

            const item = new ProjectItem(
                projectName,
                projectPath,
                projectData.targetFramework,
                projectData.outputType,
                projectData.projectType,
                isStartup,
            );

            this.projectItems.push(item);
            return item;
        } catch (err) {
            this.log(`Failed to create project item for ${projectPath}: ${err}`);
            return null;
        }
    }

    /**
     * Returns children of a ProjectItem: Dependencies folder, physical folders, and files.
     */
    private async getProjectChildren(projectItem: ProjectItem): Promise<SolutionTreeItem[]> {
        const projectData = this.projectDataCache.get(projectItem.projectPath);
        const projectDir = path.dirname(projectItem.projectPath);
        const children: SolutionTreeItem[] = [];

        // ── Dependencies folder ──────────────────────────────
        if (projectData) {
            const depsItem = new DependenciesItem();
            depsItem.parent = projectItem;
            depsItem.children = this.buildDependenciesChildren(projectData, depsItem);

            if (depsItem.children.length > 0) {
                children.push(depsItem);
            }
        }

        // ── File system tree ─────────────────────────────────
        const fsChildren = await this.getDirectoryChildren(projectDir, projectItem);
        children.push(...fsChildren);

        return children;
    }

    /**
     * Builds the children of a DependenciesItem from parsed project data.
     */
    private buildDependenciesChildren(
        projectData: ProjectData,
        parent: DependenciesItem,
    ): SolutionTreeItem[] {
        const children: SolutionTreeItem[] = [];

        // NuGet package references
        for (const pkg of projectData.packageReferences) {
            const pkgItem = new PackageReferenceItem(pkg.name, pkg.version);
            pkgItem.parent = parent;
            children.push(pkgItem);
        }

        // Project references
        for (const projRef of projectData.projectReferences) {
            const refName = path.basename(projRef.absolutePath, '.csproj');
            const refItem = new ProjectReferenceItem(refName, projRef.absolutePath);
            refItem.parent = parent;
            children.push(refItem);
        }

        return children;
    }

    /**
     * Returns the children (sub-folders and files) of a FolderItem.
     */
    private async getFolderChildren(folderItem: FolderItem): Promise<SolutionTreeItem[]> {
        return this.getDirectoryChildren(folderItem.folderPath, folderItem);
    }

    /**
     * Lists the file-system contents of a directory, creating FolderItem and FileItem nodes.
     * Excludes build output directories, VCS metadata, and system files.
     *
     * @param dirPath - Absolute path to the directory
     * @param parent - Parent tree item for setting parent references
     * @returns Sorted array of FolderItems followed by FileItems
     */
    private async getDirectoryChildren(
        dirPath: string,
        parent: SolutionTreeItem,
    ): Promise<SolutionTreeItem[]> {
        const folders: FolderItem[] = [];
        const files: FileItem[] = [];

        let entries: fs.Dirent[];
        try {
            entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
        } catch {
            return [];
        }

        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);

            if (entry.isDirectory()) {
                // Skip excluded directories
                if (EXCLUDED_DIRECTORIES.has(entry.name)) {
                    continue;
                }
                // Skip hidden directories (starting with dot)
                if (entry.name.startsWith('.') && entry.name !== '.config') {
                    continue;
                }

                const folderItem = new FolderItem(entry.name, fullPath);
                folderItem.parent = parent;
                folders.push(folderItem);
            } else if (entry.isFile()) {
                // Skip excluded files
                if (EXCLUDED_FILES.has(entry.name)) {
                    continue;
                }
                // Skip the .csproj file itself (already shown as the project node)
                if (entry.name.endsWith('.csproj')) {
                    continue;
                }

                const fileItem = new FileItem(entry.name, fullPath);
                fileItem.parent = parent;
                files.push(fileItem);
            }
        }

        // Sort: folders first (alphabetical), then files (alphabetical)
        folders.sort((a, b) => a.label!.toString().localeCompare(b.label!.toString()));
        files.sort((a, b) => a.label!.toString().localeCompare(b.label!.toString()));

        return [...folders, ...files];
    }

    // ── Private: File Discovery ──────────────────────────────────────────

    /**
     * Finds files matching a glob pattern within a root directory.
     *
     * @param rootPath - Absolute base directory for the search
     * @param pattern - VS Code glob pattern (e.g., '** /*.sln')
     * @param maxDepth - Maximum directory depth to search
     * @returns Array of absolute paths to matching files
     */
    private async findFiles(rootPath: string, pattern: string, maxDepth: number): Promise<string[]> {
        const results: string[] = [];
        const ext = pattern.replace('**/*', '');

        const walk = async (dir: string, currentDepth: number) => {
            if (currentDepth > maxDepth) return;
            try {
                const entries = await fs.promises.readdir(dir, { withFileTypes: true });
                for (const entry of entries) {
                    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'bin' || entry.name === 'obj') continue;
                    const fullPath = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        await walk(fullPath, currentDepth + 1);
                    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(ext.toLowerCase())) {
                        results.push(fullPath);
                    }
                }
            } catch {
                // ignore permissions/access errors
            }
        };

        await walk(rootPath, 1);
        return results;
    }

    // ── Private: File Watchers ───────────────────────────────────────────

    /**
     * Sets up file system watchers to auto-refresh the tree when
     * .sln or .csproj files change.
     */
    private setupFileWatchers(): void {
        this.disposeFileWatchers();

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            return;
        }

        for (const folder of workspaceFolders) {
            // Watch .sln and .slnx files
            const slnWatcher = vscode.workspace.createFileSystemWatcher(
                new vscode.RelativePattern(folder, '**/*.{sln,slnx}'),
            );
            slnWatcher.onDidChange(() => this.onProjectFileChanged('sln'));
            slnWatcher.onDidCreate(() => this.onProjectFileChanged('sln'));
            slnWatcher.onDidDelete(() => this.onProjectFileChanged('sln'));
            this.fileWatchers.push(slnWatcher);
            this.context.subscriptions.push(slnWatcher);

            // Watch .csproj files
            const csprojWatcher = vscode.workspace.createFileSystemWatcher(
                new vscode.RelativePattern(folder, '**/*.csproj'),
            );
            csprojWatcher.onDidChange(() => this.onProjectFileChanged('csproj'));
            csprojWatcher.onDidCreate(() => this.onProjectFileChanged('csproj'));
            csprojWatcher.onDidDelete(() => this.onProjectFileChanged('csproj'));
            this.fileWatchers.push(csprojWatcher);
            this.context.subscriptions.push(csprojWatcher);
        }
    }

    /**
     * Handles changes to .sln or .csproj files by re-parsing and refreshing.
     */
    private async onProjectFileChanged(fileType: 'sln' | 'csproj'): Promise<void> {
        this.log(`Detected ${fileType} file change, refreshing...`);

        if (fileType === 'sln' && this.solutionData) {
            // Re-parse the solution
            try {
                this.solutionData = await SolutionParser.parse(this.solutionData.path);
                this.projectDataCache.clear();

                for (const entry of this.solutionData.projects) {
                    if (!entry.isSolutionFolder) {
                        try {
                            const projectData = await ProjectParser.parse(entry.absolutePath);
                            this.projectDataCache.set(entry.absolutePath, projectData);
                        } catch {
                            // Project file may be temporarily unavailable
                        }
                    }
                }
            } catch {
                // Solution file may be temporarily unavailable during save
            }
        } else if (fileType === 'csproj') {
            // Re-parse all cached projects
            for (const projectPath of this.projectDataCache.keys()) {
                try {
                    const projectData = await ProjectParser.parse(projectPath);
                    this.projectDataCache.set(projectPath, projectData);
                } catch {
                    // Project file may be temporarily unavailable
                }
            }
        }

        this.refresh();
    }

    /**
     * Disposes all active file system watchers.
     */
    private disposeFileWatchers(): void {
        for (const watcher of this.fileWatchers) {
            watcher.dispose();
        }
        this.fileWatchers = [];
    }

    // ── Private: Commands ────────────────────────────────────────────────

    /**
     * Registers all tree-view-related commands.
     */
    private registerCommands(): void {
        this.context.subscriptions.push(
            vscode.commands.registerCommand('peras.solutionExplorer.refresh', () => {
                this.projectDataCache.clear();
                if (this.solutionData) {
                    this.loadSolution(this.solutionData.path);
                } else if (this.standaloneProjectPaths.length > 0) {
                    const paths = [...this.standaloneProjectPaths];
                    this.standaloneProjectPaths = [];
                    this.projectDataCache.clear();
                    for (const p of paths) {
                        this.loadProject(p);
                    }
                }
                this.refresh();
            }),
        );

        this.context.subscriptions.push(
            vscode.commands.registerCommand(
                'peras.solutionExplorer.setStartupProject',
                (item: ProjectItem) => {
                    if (item instanceof ProjectItem) {
                        this.setStartupProject(item);
                    }
                },
            ),
        );

        this.context.subscriptions.push(
            vscode.commands.registerCommand('peras.openSolution', async () => {
                const uris = await vscode.window.showOpenDialog({
                    canSelectMany: false,
                    openLabel: 'Open Solution',
                    filters: {
                        'Solution Files': ['sln', 'slnx'],
                        'Project Files': ['csproj'],
                    },
                });
                if (uris && uris.length > 0) {
                    const filePath = uris[0].fsPath;
                    const folderPath = path.dirname(filePath);

                    // Check if this folder or any parent of it is already open in the workspace
                    const workspaceFolders = vscode.workspace.workspaceFolders;
                    const isAlreadyOpen = workspaceFolders?.some(folder => {
                        const relative = path.relative(folder.uri.fsPath.toLowerCase(), folderPath.toLowerCase());
                        return !relative.startsWith('..') && !path.isAbsolute(relative);
                    });

                    if (!isAlreadyOpen) {
                        // Open the folder containing the solution/project
                        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folderPath));
                    } else {
                        // Already open, just load it
                        if (filePath.endsWith('.sln') || filePath.endsWith('.slnx')) {
                            await this.loadSolution(filePath);
                        } else if (filePath.endsWith('.csproj')) {
                            await this.loadProject(filePath);
                        }
                    }
                }
            }),
        );
    }

    // ── Private: Logging ─────────────────────────────────────────────────

    /**
     * Logs a message to the Peras output channel with a timestamp.
     */
    private log(message: string): void {
        const timestamp = new Date().toISOString();
        this.outputChannel.appendLine(`[${timestamp}] [SolutionExplorer] ${message}`);
    }
}
