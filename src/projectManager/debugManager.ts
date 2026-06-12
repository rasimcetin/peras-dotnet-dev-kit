import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { ProjectItem } from '../solutionExplorer/treeItems';
import { DotnetCli } from './dotnetCli';

export class DebugManager {
    constructor(private readonly dotnetCli: DotnetCli) {}

    /**
     * Starts a debugging session for the specified project.
     */
    public async startDebugging(projectItem: ProjectItem): Promise<void> {
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(projectItem.projectPath));
        if (!workspaceFolder) {
            vscode.window.showErrorMessage('Project is not in a workspace folder. Cannot start debugging.');
            return;
        }

        // Output path logic: bin/Debug/<targetFramework>/<projectName>.dll
        const projectDir = path.dirname(projectItem.projectPath);
        const dllName = `${projectItem.projectName}.dll`;
        const outputDll = path.join(projectDir, 'bin', 'Debug', projectItem.targetFramework, dllName);

        // Optional: Ensure it's built first
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Building ${projectItem.projectName} before debugging...`,
            cancellable: true
        }, async (progress, token) => {
            // Check if cancelled
            if (token.isCancellationRequested) return;
            await this.dotnetCli.build(projectItem.projectPath, 'Debug');
        });

        // Construct Debug Configuration
        const debugConfig: vscode.DebugConfiguration = {
            name: `.NET Core Launch (${projectItem.projectName})`,
            type: 'coreclr',
            request: 'launch',
            program: outputDll,
            args: [],
            cwd: projectDir,
            console: 'integratedTerminal',
            stopAtEntry: false,
            env: {
                'DOTNET_MODIFIABLE_ASSEMBLIES': 'debug' // Enable Edit and Continue
            }
        };

        // If it's a web project, add ASPNETCORE_ENVIRONMENT
        if (projectItem.projectPath.includes('Web') || projectItem.outputType.toLowerCase().includes('exe')) {
            // Very naive check, normally we check ProjectType
            debugConfig.env['ASPNETCORE_ENVIRONMENT'] = 'Development';
            debugConfig.hotReloadProfile = 'aspnetcore';
        } else {
            debugConfig.hotReloadProfile = 'default';
        }

        const success = await vscode.debug.startDebugging(workspaceFolder, debugConfig);
        if (!success) {
            vscode.window.showErrorMessage('Failed to start debugging. Make sure C# Dev Kit or ms-dotnettools.csharp is installed.');
        }
    }

    /**
     * Generates a launch.json file in the workspace.
     */
    public async generateLaunchJson(projectItem: ProjectItem): Promise<void> {
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(projectItem.projectPath));
        if (!workspaceFolder) {
            vscode.window.showErrorMessage('Project is not in a workspace folder.');
            return;
        }

        const vscodeDir = path.join(workspaceFolder.uri.fsPath, '.vscode');
        if (!fs.existsSync(vscodeDir)) {
            fs.mkdirSync(vscodeDir);
        }

        const launchJsonPath = path.join(vscodeDir, 'launch.json');
        
        let existingConfig: any = { version: "0.2.0", configurations: [] };
        if (fs.existsSync(launchJsonPath)) {
            try {
                existingConfig = JSON.parse(fs.readFileSync(launchJsonPath, 'utf8'));
            } catch {
                // Ignore parse errors, overwrite or append cautiously
            }
        }

        const projectDir = path.dirname(projectItem.projectPath);
        const relativeDll = path.relative(workspaceFolder.uri.fsPath, path.join(projectDir, 'bin', 'Debug', projectItem.targetFramework, `${projectItem.projectName}.dll`));
        const unixPath = relativeDll.replace(/\\/g, '/');

        const newConfig: any = {
            name: `Debug ${projectItem.projectName}`,
            type: "coreclr",
            request: "launch",
            preLaunchTask: "peras-dotnet: build",
            program: `\${workspaceFolder}/${unixPath}`,
            args: [],
            cwd: `\${workspaceFolder}/${path.relative(workspaceFolder.uri.fsPath, projectDir).replace(/\\/g, '/')}`,
            console: "integratedTerminal",
            stopAtEntry: false,
            env: {
                "DOTNET_MODIFIABLE_ASSEMBLIES": "debug"
            }
        };

        if (projectItem.projectPath.includes('Web') || projectItem.outputType.toLowerCase().includes('exe')) {
            newConfig.env['ASPNETCORE_ENVIRONMENT'] = 'Development';
            newConfig.hotReloadProfile = 'aspnetcore';
        } else {
            newConfig.hotReloadProfile = 'default';
        }

        // Check if config already exists
        const exists = existingConfig.configurations.find((c: any) => c.name === newConfig.name);
        if (!exists) {
            existingConfig.configurations.push(newConfig);
            fs.writeFileSync(launchJsonPath, JSON.stringify(existingConfig, null, 4), 'utf8');
            vscode.window.showInformationMessage('launch.json updated successfully.');
            
            // Open the file
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(launchJsonPath));
            await vscode.window.showTextDocument(doc);
        } else {
            vscode.window.showInformationMessage('Debug configuration already exists in launch.json.');
        }
    }
}
