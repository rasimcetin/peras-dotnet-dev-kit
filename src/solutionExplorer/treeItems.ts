/**
 * @module treeItems
 * Tree item classes for the Solution Explorer TreeView.
 *
 * Provides a hierarchy of VS Code TreeItem subclasses representing
 * .NET solution structure: solutions, projects, dependencies, files, and folders.
 */

import * as vscode from 'vscode';
import * as path from 'path';

/** Map of project types to their codicon icon names. */
const PROJECT_TYPE_ICON_MAP: Record<string, string> = {
    'console': 'terminal',
    'web': 'globe',
    'blazor': 'flame',
    'maui': 'device-mobile',
    'wpf': 'window',
    'winforms': 'window',
    'library': 'library',
    'test': 'beaker',
    'worker': 'server-process',
    'unknown': 'project',
};

// ─── Helper Functions ────────────────────────────────────────────────────────

/**
 * Returns a ThemeIcon for a given .NET project type.
 * @param projectType - The detected project type string
 */
function getProjectIcon(projectType: string): vscode.ThemeIcon {
    const iconName = PROJECT_TYPE_ICON_MAP[projectType] ?? PROJECT_TYPE_ICON_MAP['unknown'];
    return new vscode.ThemeIcon(iconName);
}

// ─── Base Tree Item ──────────────────────────────────────────────────────────

/**
 * Base class for all Solution Explorer tree items.
 * Provides parent/child relationship tracking shared by every node type.
 */
export class SolutionTreeItem extends vscode.TreeItem {
    /** Direct children of this node (populated by the provider). */
    children?: SolutionTreeItem[];

    /** Parent node in the tree hierarchy. */
    parent?: SolutionTreeItem;

    constructor(
        label: string,
        collapsibleState: vscode.TreeItemCollapsibleState = vscode.TreeItemCollapsibleState.None,
    ) {
        super(label, collapsibleState);
    }
}

// ─── Solution Node ───────────────────────────────────────────────────────────

/**
 * Represents a Visual Studio Solution (.sln) file in the tree.
 * Serves as the root node when a solution is loaded.
 */
export class SolutionItem extends SolutionTreeItem {
    /** Absolute path to the .sln file. */
    public readonly solutionPath: string;

    override contextValue = 'solution' as const;

    constructor(solutionName: string, solutionPath: string) {
        super(solutionName, vscode.TreeItemCollapsibleState.Expanded);
        this.solutionPath = solutionPath;
        this.iconPath = vscode.ThemeIcon.File;
        this.tooltip = new vscode.MarkdownString(
            `**Solution:** ${solutionName}\n\n$(file) \`${solutionPath}\``,
        );
        this.description = path.dirname(solutionPath);
        this.resourceUri = vscode.Uri.file(solutionPath);
    }
}

// ─── Project Node ────────────────────────────────────────────────────────────

/**
 * Represents a .NET project (.csproj) in the tree.
 * Displays project name with target framework and output type metadata.
 */
export class ProjectItem extends SolutionTreeItem {
    /** Absolute path to the .csproj file. */
    public readonly projectPath: string;

    /** Display name of the project (without extension). */
    public readonly projectName: string;

    /** Target framework moniker (e.g., "net8.0"). */
    public readonly targetFramework: string;

    /** Build output type (e.g., "Exe", "Library"). */
    public readonly outputType: string;

    /** Whether this project is the startup project for run/debug. */
    public isStartupProject: boolean;

    override contextValue = 'project' as const;

    constructor(
        projectName: string,
        projectPath: string,
        targetFramework: string,
        outputType: string,
        projectType: string = 'unknown',
        isStartupProject: boolean = false,
    ) {
        super(projectName, vscode.TreeItemCollapsibleState.Collapsed);
        this.projectName = projectName;
        this.projectPath = projectPath;
        this.targetFramework = targetFramework;
        this.outputType = outputType;
        this.isStartupProject = isStartupProject;

        this.iconPath = getProjectIcon(projectType);
        this.description = targetFramework;
        this.resourceUri = vscode.Uri.file(projectPath);

        const startupLabel = isStartupProject ? ' ⭐ *Startup Project*' : '';
        this.tooltip = new vscode.MarkdownString(
            `**Project:** ${projectName}${startupLabel}\n\n` +
            `$(file) \`${projectPath}\`\n\n` +
            `| Property | Value |\n` +
            `|---|---|\n` +
            `| Framework | ${targetFramework} |\n` +
            `| Output Type | ${outputType || 'Library'} |\n` +
            `| Project Type | ${projectType} |`,
        );
    }

    /**
     * Updates the startup project visual indicator.
     * @param isStartup - Whether this project should be marked as startup
     */
    public setStartup(isStartup: boolean): void {
        this.isStartupProject = isStartup;
        if (isStartup) {
            this.iconPath = new vscode.ThemeIcon('star-full');
        }
    }
}

// ─── Dependencies Folder ─────────────────────────────────────────────────────

/**
 * Virtual folder node that groups NuGet package references and project references.
 */
export class DependenciesItem extends SolutionTreeItem {
    override contextValue = 'dependencies' as const;

    constructor() {
        super('Dependencies', vscode.TreeItemCollapsibleState.Collapsed);
        this.iconPath = new vscode.ThemeIcon('package');
        this.tooltip = 'NuGet packages and project references';
    }
}

// ─── Package Reference ───────────────────────────────────────────────────────

/**
 * Represents a NuGet PackageReference from a .csproj file.
 * Shows package name and version as description text.
 */
export class PackageReferenceItem extends SolutionTreeItem {
    /** NuGet package identifier. */
    public readonly packageName: string;

    /** Resolved or specified version string. */
    public readonly version: string;

    override contextValue = 'packageReference' as const;

    constructor(packageName: string, version: string) {
        super(packageName, vscode.TreeItemCollapsibleState.None);
        this.packageName = packageName;
        this.version = version;
        this.iconPath = new vscode.ThemeIcon('symbol-package');
        this.description = version;
        this.tooltip = new vscode.MarkdownString(
            `**NuGet Package:** ${packageName}\n\n` +
            `**Version:** ${version}`,
        );
    }
}

// ─── Project Reference ───────────────────────────────────────────────────────

/**
 * Represents a ProjectReference from a .csproj file.
 * Shows the referenced project name with its relative path.
 */
export class ProjectReferenceItem extends SolutionTreeItem {
    /** Absolute path to the referenced .csproj file. */
    public readonly referencePath: string;

    override contextValue = 'projectReference' as const;

    constructor(projectName: string, referencePath: string) {
        super(projectName, vscode.TreeItemCollapsibleState.None);
        this.referencePath = referencePath;
        this.iconPath = new vscode.ThemeIcon('references');
        this.description = path.relative(path.dirname(referencePath), referencePath) || referencePath;
        this.tooltip = new vscode.MarkdownString(
            `**Project Reference:** ${projectName}\n\n` +
            `$(file) \`${referencePath}\``,
        );
    }
}

// ─── Folder Node ─────────────────────────────────────────────────────────────

/**
 * Represents a physical file-system folder within a project directory.
 */
export class FolderItem extends SolutionTreeItem {
    /** Absolute path to this folder on disk. */
    public readonly folderPath: string;

    override contextValue = 'folder' as const;

    constructor(folderName: string, folderPath: string) {
        super(folderName, vscode.TreeItemCollapsibleState.Collapsed);
        this.folderPath = folderPath;
        this.iconPath = vscode.ThemeIcon.Folder;
        this.tooltip = folderPath;
        this.resourceUri = vscode.Uri.file(folderPath);
    }
}

// ─── File Node ───────────────────────────────────────────────────────────────

/**
 * Represents a physical file within a project directory.
 * Clicking the item opens the file in the editor.
 */
export class FileItem extends SolutionTreeItem {
    /** Absolute path to this file on disk. */
    public readonly filePath: string;

    override contextValue = 'file' as const;

    constructor(fileName: string, filePath: string) {
        super(fileName, vscode.TreeItemCollapsibleState.None);
        this.filePath = filePath;
        this.iconPath = vscode.ThemeIcon.File;
        this.tooltip = filePath;
        this.resourceUri = vscode.Uri.file(filePath);
        this.command = {
            command: 'vscode.open',
            title: 'Open File',
            arguments: [vscode.Uri.file(filePath)],
        };
    }
}

// ─── Solution Folder ─────────────────────────────────────────────────────────

/**
 * Represents a virtual Solution Folder that groups projects within a solution.
 * Solution folders exist only in the .sln file; they have no physical directory.
 */
export class SolutionFolderItem extends SolutionTreeItem {
    override contextValue = 'solutionFolder' as const;

    constructor(folderName: string) {
        super(folderName, vscode.TreeItemCollapsibleState.Collapsed);
        this.iconPath = new vscode.ThemeIcon('folder-library');
        this.tooltip = `Solution Folder: ${folderName}`;
    }
}
