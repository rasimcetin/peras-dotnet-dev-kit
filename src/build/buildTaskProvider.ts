/**
 * @fileoverview VS Code Task Provider for .NET CLI commands.
 *
 * Auto-discovers .csproj and .sln files in the workspace and generates
 * build, run, test, clean, restore, and publish tasks. Each task uses
 * a ShellExecution pointing to the dotnet CLI with the $peras-dotnet
 * problem matcher for inline error reporting.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

/**
 * Task definition shape for the `peras-dotnet` task type as declared
 * in package.json's `contributes.taskDefinitions`.
 */
interface PerasDotnetTaskDefinition extends vscode.TaskDefinition {
    /** The dotnet command to execute (build, run, test, publish, clean, restore). */
    command: string;
    /** Path to the project or solution file. */
    project?: string;
    /** Build configuration (Debug/Release). */
    configuration?: string;
    /** Target framework (e.g., "net8.0"). */
    framework?: string;
    /** Additional CLI arguments. */
    args?: string[];
}

/** The task type identifier matching package.json taskDefinitions. */
const TASK_TYPE = 'peras-dotnet';

/** Problem matcher name from package.json. */
const PROBLEM_MATCHER = '$peras-dotnet';

/**
 * Provides auto-discovered dotnet CLI tasks for every .NET project in the workspace.
 *
 * For each discovered project, the following tasks are generated:
 * - **build**: Compiles the project
 * - **run**: Builds and runs the project
 * - **test**: Runs unit tests (only for test projects)
 * - **clean**: Cleans build output
 * - **restore**: Restores NuGet packages
 * - **publish**: Publishes the project for deployment
 *
 * @example
 * ```typescript
 * const provider = new DotnetBuildTaskProvider();
 * context.subscriptions.push(
 *     vscode.tasks.registerTaskProvider('peras-dotnet', provider)
 * );
 * ```
 */
export class DotnetBuildTaskProvider implements vscode.TaskProvider {
    /**
     * Auto-discovers .NET projects in the workspace and returns a set of
     * tasks for each project.
     *
     * @returns Array of auto-discovered tasks, or `undefined` if no workspace is open.
     */
    public async provideTasks(): Promise<vscode.Task[]> {
        const tasks: vscode.Task[] = [];

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            return tasks;
        }

        // Discover .csproj files across all workspace folders
        const projectFiles = await vscode.workspace.findFiles(
            '**/*.csproj',
            '**/node_modules/**'
        );

        const config = vscode.workspace.getConfiguration('peras');
        const defaultConfiguration = config.get<string>('defaultConfiguration', 'Debug');

        for (const projectUri of projectFiles) {
            const projectPath = projectUri.fsPath;
            const projectName = path.basename(projectPath, '.csproj');

            // Determine the workspace folder this project belongs to
            const workspaceFolder = vscode.workspace.getWorkspaceFolder(projectUri);
            if (!workspaceFolder) {
                continue;
            }

            // Build task
            tasks.push(createBuildTask(projectPath, projectName, defaultConfiguration, workspaceFolder));

            // Run task
            tasks.push(createRunTask(projectPath, projectName, defaultConfiguration, workspaceFolder));

            // Test task — only create if project looks like a test project
            if (await isTestProject(projectPath)) {
                tasks.push(createTestTask(projectPath, projectName, workspaceFolder));
            }

            // Clean task
            tasks.push(createCleanTask(projectPath, projectName, workspaceFolder));

            // Restore task
            tasks.push(createRestoreTask(projectPath, projectName, workspaceFolder));

            // Publish task
            tasks.push(createPublishTask(projectPath, projectName, defaultConfiguration, workspaceFolder));
        }

        return tasks;
    }

    /**
     * Resolves a task that was previously returned by `provideTasks()` or
     * defined in tasks.json. Sets the execution if not already present.
     *
     * @param task - The task to resolve.
     * @returns The resolved task, or `undefined` if it cannot be resolved.
     */
    public resolveTask(task: vscode.Task): vscode.Task | undefined {
        const definition = task.definition as PerasDotnetTaskDefinition;

        if (definition.type !== TASK_TYPE || !definition.command) {
            return undefined;
        }

        // If the task already has an execution, return it as-is
        if (task.execution) {
            return task;
        }

        // Build the dotnet command from the task definition
        const args: string[] = [definition.command];

        if (definition.project) {
            args.push(definition.project);
        }

        if (definition.configuration) {
            args.push('--configuration', definition.configuration);
        }

        if (definition.framework) {
            args.push('--framework', definition.framework);
        }

        if (definition.args) {
            args.push(...definition.args);
        }

        const dotnetPath = getDotnetPath();

        const resolvedTask = new vscode.Task(
            definition,
            task.scope ?? vscode.TaskScope.Workspace,
            task.name,
            TASK_TYPE,
            new vscode.ShellExecution(dotnetPath, args),
            PROBLEM_MATCHER
        );

        resolvedTask.group = task.group;
        resolvedTask.presentationOptions = task.presentationOptions;

        return resolvedTask;
    }
}

/**
 * Creates a dotnet build task for a project.
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @param projectName - Display name of the project (without extension).
 * @param configuration - Build configuration (Debug/Release).
 * @param workspaceFolder - The workspace folder containing the project.
 * @returns A configured VS Code Task for building.
 */
export function createBuildTask(
    projectPath: string,
    projectName: string,
    configuration: string,
    workspaceFolder: vscode.WorkspaceFolder
): vscode.Task {
    const definition: PerasDotnetTaskDefinition = {
        type: TASK_TYPE,
        command: 'build',
        project: projectPath,
        configuration,
    };

    const dotnetPath = getDotnetPath();
    const args = ['build', projectPath, '--configuration', configuration];

    const task = new vscode.Task(
        definition,
        workspaceFolder,
        `build ${projectName}`,
        TASK_TYPE,
        new vscode.ShellExecution(dotnetPath, args),
        PROBLEM_MATCHER
    );

    task.group = vscode.TaskGroup.Build;
    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Silent,
        panel: vscode.TaskPanelKind.Shared,
        showReuseMessage: false,
    };

    return task;
}

/**
 * Creates a dotnet run task that builds and executes the project in a terminal.
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @param projectName - Display name of the project.
 * @param configuration - Build configuration (Debug/Release).
 * @param workspaceFolder - The workspace folder containing the project.
 * @returns A configured VS Code Task for running.
 */
export function createRunTask(
    projectPath: string,
    projectName: string,
    configuration: string,
    workspaceFolder: vscode.WorkspaceFolder
): vscode.Task {
    const definition: PerasDotnetTaskDefinition = {
        type: TASK_TYPE,
        command: 'run',
        project: projectPath,
        configuration,
    };

    const dotnetPath = getDotnetPath();
    const args = ['run', '--project', projectPath, '--configuration', configuration];

    const task = new vscode.Task(
        definition,
        workspaceFolder,
        `run ${projectName}`,
        TASK_TYPE,
        new vscode.ShellExecution(dotnetPath, args),
        PROBLEM_MATCHER
    );

    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Always,
        panel: vscode.TaskPanelKind.Dedicated,
        showReuseMessage: false,
        clear: true,
    };

    return task;
}

/**
 * Creates a dotnet test task for a test project.
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @param projectName - Display name of the project.
 * @param workspaceFolder - The workspace folder containing the project.
 * @param filter - Optional test filter expression (e.g., "FullyQualifiedName~MyTest").
 * @returns A configured VS Code Task for testing.
 */
export function createTestTask(
    projectPath: string,
    projectName: string,
    workspaceFolder: vscode.WorkspaceFolder,
    filter?: string
): vscode.Task {
    const definition: PerasDotnetTaskDefinition = {
        type: TASK_TYPE,
        command: 'test',
        project: projectPath,
    };

    const dotnetPath = getDotnetPath();
    const args = ['test', projectPath, '--verbosity', 'normal'];

    if (filter) {
        args.push('--filter', filter);
    }

    const task = new vscode.Task(
        definition,
        workspaceFolder,
        `test ${projectName}`,
        TASK_TYPE,
        new vscode.ShellExecution(dotnetPath, args),
        PROBLEM_MATCHER
    );

    task.group = vscode.TaskGroup.Test;
    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Always,
        panel: vscode.TaskPanelKind.Shared,
        showReuseMessage: false,
    };

    return task;
}

/**
 * Creates a dotnet clean task for a project.
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @param projectName - Display name of the project.
 * @param workspaceFolder - The workspace folder containing the project.
 * @returns A configured VS Code Task for cleaning.
 */
export function createCleanTask(
    projectPath: string,
    projectName: string,
    workspaceFolder: vscode.WorkspaceFolder
): vscode.Task {
    const definition: PerasDotnetTaskDefinition = {
        type: TASK_TYPE,
        command: 'clean',
        project: projectPath,
    };

    const dotnetPath = getDotnetPath();
    const args = ['clean', projectPath];

    const task = new vscode.Task(
        definition,
        workspaceFolder,
        `clean ${projectName}`,
        TASK_TYPE,
        new vscode.ShellExecution(dotnetPath, args),
        PROBLEM_MATCHER
    );

    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Silent,
        panel: vscode.TaskPanelKind.Shared,
        showReuseMessage: false,
    };

    return task;
}

/**
 * Creates a dotnet publish task for deployment.
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @param projectName - Display name of the project.
 * @param configuration - Build configuration (Debug/Release).
 * @param workspaceFolder - The workspace folder containing the project.
 * @param output - Optional output directory for published artifacts.
 * @returns A configured VS Code Task for publishing.
 */
export function createPublishTask(
    projectPath: string,
    projectName: string,
    configuration: string,
    workspaceFolder: vscode.WorkspaceFolder,
    output?: string
): vscode.Task {
    const definition: PerasDotnetTaskDefinition = {
        type: TASK_TYPE,
        command: 'publish',
        project: projectPath,
        configuration,
    };

    const dotnetPath = getDotnetPath();
    const args = ['publish', projectPath, '--configuration', configuration];

    if (output) {
        args.push('--output', output);
    }

    const task = new vscode.Task(
        definition,
        workspaceFolder,
        `publish ${projectName}`,
        TASK_TYPE,
        new vscode.ShellExecution(dotnetPath, args),
        PROBLEM_MATCHER
    );

    task.group = vscode.TaskGroup.Build;
    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Always,
        panel: vscode.TaskPanelKind.Shared,
        showReuseMessage: false,
    };

    return task;
}

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/**
 * Creates a dotnet restore task for a project.
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @param projectName - Display name of the project.
 * @param workspaceFolder - The workspace folder containing the project.
 * @returns A configured VS Code Task for restoring NuGet packages.
 */
function createRestoreTask(
    projectPath: string,
    projectName: string,
    workspaceFolder: vscode.WorkspaceFolder
): vscode.Task {
    const definition: PerasDotnetTaskDefinition = {
        type: TASK_TYPE,
        command: 'restore',
        project: projectPath,
    };

    const dotnetPath = getDotnetPath();
    const args = ['restore', projectPath];

    const task = new vscode.Task(
        definition,
        workspaceFolder,
        `restore ${projectName}`,
        TASK_TYPE,
        new vscode.ShellExecution(dotnetPath, args),
        PROBLEM_MATCHER
    );

    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Silent,
        panel: vscode.TaskPanelKind.Shared,
        showReuseMessage: false,
    };

    return task;
}

/**
 * Returns the configured dotnet CLI path, defaulting to "dotnet".
 */
function getDotnetPath(): string {
    const config = vscode.workspace.getConfiguration('peras');
    return config.get<string>('dotnetPath', 'dotnet');
}

/**
 * Heuristically determines whether a project is a test project by checking
 * for common test SDK references or naming conventions.
 *
 * Checks:
 * 1. Project file contains `Microsoft.NET.Test.Sdk` reference
 * 2. Project name ends with `.Tests`, `.Test`, `.UnitTests`, or `.IntegrationTests`
 *
 * @param projectPath - Absolute path to the .csproj file.
 * @returns `true` if the project appears to be a test project.
 */
async function isTestProject(projectPath: string): Promise<boolean> {
    const projectName = path.basename(projectPath, '.csproj').toLowerCase();

    // Check naming conventions
    const testSuffixes = ['.tests', '.test', '.unittests', '.integrationtests', '.specs'];
    if (testSuffixes.some(suffix => projectName.endsWith(suffix))) {
        return true;
    }

    // Check project file content for test SDK references
    try {
        const content = await fs.promises.readFile(projectPath, 'utf-8');
        return content.includes('Microsoft.NET.Test.Sdk') ||
               content.includes('xunit') ||
               content.includes('NUnit') ||
               content.includes('MSTest');
    } catch {
        return false;
    }
}
