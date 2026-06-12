import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { DotnetCli } from './dotnetCli';
import { TemplateManager, ProjectTemplate } from './templateManager';
import { ProjectParser } from '../solutionExplorer/projectParser';

export class ProjectManager {
    private clipboardPath?: string;
    private clipboardAction?: 'cut' | 'copy';

    constructor(
        private readonly dotnetCli: DotnetCli,
        private readonly templateManager: TemplateManager
    ) {}

    /**
     * Wizard to create a new .NET Project using QuickPick and InputBoxes.
     */
    public async createNewProject(solutionPath?: string): Promise<void> {
        try {
            // 1. Select Project Type
            let templates = this.templateManager.getProjectTemplates();
            try {
                // Discover templates dynamically
                const result = await this.dotnetCli.exec(['new', 'list']);
                const lines = result.stdout.split(/\r?\n/);
                let parseMode = false;
                const dynamicTemplates: ProjectTemplate[] = [];
                for (const line of lines) {
                    if (line.startsWith('----')) {
                        parseMode = true;
                        continue;
                    }
                    if (parseMode && line.trim().length > 0) {
                        // "Template Name    Short Name    Language    Tags"
                        // Try to split by 2 or more spaces
                        const parts = line.split(/  +/);
                        if (parts.length >= 2) {
                            const name = parts[0].trim();
                            const shortName = parts[1].trim();
                            // avoid duplicates if already in static list
                            if (!templates.some(t => t.template === shortName)) {
                                dynamicTemplates.push({
                                    label: name,
                                    description: shortName,
                                    detail: 'Dynamic template from dotnet new',
                                    template: shortName,
                                    icon: 'project',
                                    defaultFramework: 'net8.0',
                                    supportsFrameworkSelection: false
                                });
                            }
                        }
                    }
                }
                templates = [...templates, ...dynamicTemplates];
            } catch (e) {
                // fallback to static templates
            }
            const selectedTemplate = await vscode.window.showQuickPick(
                templates.map(t => ({
                    label: `$(${t.icon}) ${t.label}`,
                    description: t.description,
                    detail: t.detail,
                    value: t
                })),
                {
                    placeHolder: 'Select a project template',
                    ignoreFocusOut: true
                }
            );

            if (!selectedTemplate) {
                return;
            }

            const template: ProjectTemplate = selectedTemplate.value;

            // 2. Enter Project Name
            const name = await vscode.window.showInputBox({
                prompt: 'Enter the project name',
                placeHolder: 'MyProject',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (!value || value.trim().length === 0) {
                        return 'Project name cannot be empty';
                    }
                    if (/[\\/:*?"<>|]/.test(value)) {
                        return 'Project name contains invalid characters';
                    }
                    return null;
                }
            });

            if (!name) {
                return;
            }

            // 3. Select Target Framework
            let framework: string | undefined = template.defaultFramework;
            if (template.supportsFrameworkSelection) {
                const frameworks = ['net8.0', 'net9.0', 'net10.0'];
                const selectedFw = await vscode.window.showQuickPick(frameworks, {
                    placeHolder: `Select target framework (Default: ${template.defaultFramework})`,
                    ignoreFocusOut: true
                });
                if (selectedFw) {
                    framework = selectedFw;
                }
            }

            // 4. Select Output Directory
            const folderUris = await vscode.window.showOpenDialog({
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: 'Select project location',
                defaultUri: solutionPath ? vscode.Uri.file(path.dirname(solutionPath)) : vscode.workspace.workspaceFolders?.[0]?.uri
            });

            if (!folderUris || folderUris.length === 0) {
                return;
            }

            const baseDir = folderUris[0].fsPath;
            const outputDir = path.join(baseDir, name);

            // 5. Check if there are existing solution files in the workspace to add to
            let addToSolutionPath: string | undefined = solutionPath;

            if (!addToSolutionPath) {
                const slnFiles = [
                    ...await vscode.workspace.findFiles('**/*.sln', null, 10),
                    ...await vscode.workspace.findFiles('**/*.slnx', null, 10)
                ];
                if (slnFiles.length > 0) {
                    const slnOptions = [
                        { label: 'Do not add to a solution', value: undefined },
                        ...slnFiles.map(uri => ({
                            label: path.basename(uri.fsPath),
                            description: vscode.workspace.asRelativePath(uri),
                            value: uri.fsPath
                        }))
                    ];

                    const selectedSln = await vscode.window.showQuickPick(slnOptions, {
                        placeHolder: 'Add project to an existing solution?',
                        ignoreFocusOut: true
                    });

                    if (selectedSln && selectedSln.value) {
                        addToSolutionPath = selectedSln.value;
                    }
                }
            }

            // 6. Execute Project Creation
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Creating project "${name}"...`,
                cancellable: false
            }, async (progress) => {
                const args: string[] = [];
                if (framework) {
                    args.push('--framework', framework);
                }

                await this.dotnetCli.newProject(template.template, name, outputDir, args);

                if (addToSolutionPath) {
                    progress.report({ message: 'Adding project to solution...' });
                    const relativeProjPath = path.relative(path.dirname(addToSolutionPath), path.join(outputDir, `${name}.csproj`));
                    await this.dotnetCli.exec(['sln', addToSolutionPath, 'add', path.join(outputDir, `${name}.csproj`)]);
                }
            });

            vscode.window.showInformationMessage(`Project "${name}" created successfully.`);

            // 7. Refresh Solution Explorer
            await vscode.commands.executeCommand('peras.solutionExplorer.refresh');

        } catch (error: any) {
            vscode.window.showErrorMessage(`Failed to create project: ${error.message || error}`);
        }
    }

    /**
     * Wizard to create a new .NET Solution (.sln) file.
     */
    public async createNewSolution(): Promise<void> {
        try {
            // 1. Enter Solution Name
            const name = await vscode.window.showInputBox({
                prompt: 'Enter the solution name',
                placeHolder: 'MySolution',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (!value || value.trim().length === 0) {
                        return 'Solution name cannot be empty';
                    }
                    return null;
                }
            });

            if (!name) {
                return;
            }

            // 2. Select Output Directory
            const folderUris = await vscode.window.showOpenDialog({
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: 'Select solution location',
                defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri
            });

            if (!folderUris || folderUris.length === 0) {
                return;
            }

            const outputDir = folderUris[0].fsPath;

            // 3. Execute Solution Creation
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Creating solution "${name}"...`,
                cancellable: false
            }, async () => {
                await this.dotnetCli.exec(['new', 'sln', '-n', name, '-o', outputDir]);
            });

            vscode.window.showInformationMessage(`Solution "${name}" created successfully.`);

            // 4. Refresh Solution Explorer
            await vscode.commands.executeCommand('peras.solutionExplorer.refresh');

        } catch (error: any) {
            vscode.window.showErrorMessage(`Failed to create solution: ${error.message || error}`);
        }
    }

    /**
     * Creates a new directory.
     */
    public async addFolder(targetDir: string): Promise<void> {
        try {
            const folderName = await vscode.window.showInputBox({
                prompt: `Enter the name of the new folder`,
                placeHolder: 'NewFolder',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (!value || value.trim().length === 0) {
                        return 'Folder name cannot be empty';
                    }
                    if (/[\\/:*?"<>|]/.test(value)) {
                        return 'Folder name contains invalid characters';
                    }
                    return null;
                }
            });

            if (!folderName) {
                return;
            }

            const folderPath = path.join(targetDir, folderName);
            if (fs.existsSync(folderPath)) {
                vscode.window.showErrorMessage(`A folder named '${folderName}' already exists.`);
                return;
            }

            fs.mkdirSync(folderPath, { recursive: true });
            
            // Refresh Solution Explorer
            await vscode.commands.executeCommand('peras.solutionExplorer.refresh');
            
        } catch (error: any) {
            vscode.window.showErrorMessage(`Failed to create folder: ${error.message || error}`);
        }
    }

    /**
     * Wizard to add a new file (Class, Interface, etc.) in a target directory with namespace resolution.
     */
    public async addNewFile(targetDir: string): Promise<void> {
        try {
            // 1. Select File Type
            const fileTypes = [
                { label: 'Class', value: 'class', detail: 'public class MyClass' },
                { label: 'Interface', value: 'interface', detail: 'public interface IMyInterface' },
                { label: 'Record', value: 'record', detail: 'public record MyRecord(...)' },
                { label: 'Enum', value: 'enum', detail: 'public enum MyEnum' },
                { label: 'Struct', value: 'struct', detail: 'public struct MyStruct' },
                { label: 'Web API Controller', value: 'controller', detail: 'ASP.NET Core Controller' },
                { label: 'Razor Component', value: 'razor', detail: 'Blazor component (.razor)' },
                { label: 'XAML Page/Control', value: 'xaml', detail: 'UI description file (.xaml)' },
                { label: 'xUnit Test Class', value: 'xunit', detail: 'Unit tests using xUnit' },
                { label: 'NUnit Test Class', value: 'nunit', detail: 'Unit tests using NUnit' },
                { label: 'MSTest Test Class', value: 'mstest', detail: 'Unit tests using MSTest' },
                { label: 'Empty File', value: 'empty', detail: 'An empty text file' }
            ];

            const selectedType = await vscode.window.showQuickPick(fileTypes, {
                placeHolder: 'Select file type to add',
                ignoreFocusOut: true
            });

            if (!selectedType) {
                return;
            }

            // 2. Enter File Name
            const fileName = await vscode.window.showInputBox({
                prompt: `Enter the name of the new ${selectedType.label}`,
                placeHolder: selectedType.value === 'controller' ? 'WeatherForecastController' : 'MyItem',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (!value || value.trim().length === 0) {
                        return 'File name cannot be empty';
                    }
                    if (/[\\/:*?"<>|]/.test(value)) {
                        return 'File name contains invalid characters';
                    }
                    return null;
                }
            });

            if (!fileName) {
                return;
            }

            // Resolve File Extension
            let ext = '.cs';
            if (selectedType.value === 'razor') {
                ext = '.razor';
            } else if (selectedType.value === 'xaml') {
                ext = '.xaml';
            } else if (selectedType.value === 'empty') {
                ext = '';
            }

            let finalFileName = fileName;
            if (ext && !fileName.toLowerCase().endsWith(ext)) {
                finalFileName += ext;
            }

            const targetFilePath = path.join(targetDir, finalFileName);
            if (fs.existsSync(targetFilePath)) {
                vscode.window.showErrorMessage(`File "${finalFileName}" already exists in the target directory.`);
                return;
            }

            // 3. Resolve Namespace
            const resolvedNamespace = await this.resolveNamespace(targetDir);

            // 4. Generate Content
            let content = '';
            const className = path.basename(finalFileName, ext);

            if (selectedType.value !== 'empty') {
                content = this.templateManager.getFileTemplate(selectedType.value, className, resolvedNamespace);
            }

            // 5. Write File
            fs.mkdirSync(targetDir, { recursive: true });
            fs.writeFileSync(targetFilePath, content, 'utf8');

            // 6. Handle XAML code-behind file creation if XAML was selected
            if (selectedType.value === 'xaml') {
                const codeBehindPath = targetFilePath + '.cs';
                if (!fs.existsSync(codeBehindPath)) {
                    const codeBehindContent = this.templateManager.getFileTemplate('xaml.cs', className, resolvedNamespace);
                    fs.writeFileSync(codeBehindPath, codeBehindContent, 'utf8');
                }
            }

            // 7. Open the newly created file
            const doc = await vscode.workspace.openTextDocument(targetFilePath);
            await vscode.window.showTextDocument(doc);

            // 8. Refresh Tree
            await vscode.commands.executeCommand('peras.solutionExplorer.refresh');

        } catch (error: any) {
            vscode.window.showErrorMessage(`Failed to add file: ${error.message || error}`);
        }
    }

    /**
     * Helper to add a Class directly.
     */
    public async addClass(targetDir: string): Promise<void> {
        const name = await vscode.window.showInputBox({
            prompt: 'Enter class name',
            placeHolder: 'MyClass',
            ignoreFocusOut: true
        });
        if (!name) { return; }
        const resolvedNamespace = await this.resolveNamespace(targetDir);
        const fileName = name.endsWith('.cs') ? name : name + '.cs';
        const className = path.basename(fileName, '.cs');
        const content = this.templateManager.getFileTemplate('class', className, resolvedNamespace);
        const filePath = path.join(targetDir, fileName);
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(filePath, content, 'utf8');
        const doc = await vscode.workspace.openTextDocument(filePath);
        await vscode.window.showTextDocument(doc);
        await vscode.commands.executeCommand('peras.solutionExplorer.refresh');
    }

    /**
     * Helper to add an Interface directly.
     */
    public async addInterface(targetDir: string): Promise<void> {
        const name = await vscode.window.showInputBox({
            prompt: 'Enter interface name',
            placeHolder: 'IMyInterface',
            ignoreFocusOut: true
        });
        if (!name) { return; }
        const resolvedNamespace = await this.resolveNamespace(targetDir);
        const fileName = name.endsWith('.cs') ? name : name + '.cs';
        const interfaceName = path.basename(fileName, '.cs');
        const content = this.templateManager.getFileTemplate('interface', interfaceName, resolvedNamespace);
        const filePath = path.join(targetDir, fileName);
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(filePath, content, 'utf8');
        const doc = await vscode.workspace.openTextDocument(filePath);
        await vscode.window.showTextDocument(doc);
        await vscode.commands.executeCommand('peras.solutionExplorer.refresh');
    }

    /**
     * Traverse upwards from targetDir to locate the closest .csproj file and resolve the namespace.
     */
    private async resolveNamespace(targetDir: string): Promise<string> {
        let currentDir = targetDir;
        let csprojPath: string | undefined;

        // Traverse up to find .csproj
        while (true) {
            const files = fs.readdirSync(currentDir);
            const csproj = files.find(f => f.endsWith('.csproj'));
            if (csproj) {
                csprojPath = path.join(currentDir, csproj);
                break;
            }

            const parent = path.dirname(currentDir);
            if (parent === currentDir) {
                break;
            }
            currentDir = parent;
        }

        if (!csprojPath) {
            // Default fallback if no project file is found in parents
            return path.basename(targetDir) || 'MyNamespace';
        }

        try {
            // Parse csproj using ProjectParser to get RootNamespace
            const projectData = await ProjectParser.parse(csprojPath);
            let rootNamespace = projectData.rootNamespace;

            if (!rootNamespace) {
                rootNamespace = path.basename(csprojPath, '.csproj');
            }

            // Calculate folder path relative to the csproj directory
            const projDir = path.dirname(csprojPath);
            const relativePath = path.relative(projDir, targetDir);

            if (!relativePath || relativePath.trim() === '') {
                return rootNamespace;
            }

            // Format relative path as a sub-namespace (replace path separators with dots)
            const subNamespace = relativePath
                .split(path.sep)
                .filter(part => part && part !== '.' && part !== '..')
                .join('.');

            return subNamespace ? `${rootNamespace}.${subNamespace}` : rootNamespace;

        } catch {
            // Fallback to directory/project folder names if parsing fails
            const projName = path.basename(csprojPath, '.csproj');
            const projDir = path.dirname(csprojPath);
            const relativePath = path.relative(projDir, targetDir);
            const subNamespace = relativePath
                .split(path.sep)
                .filter(part => part && part !== '.' && part !== '..')
                .join('.');
            return subNamespace ? `${projName}.${subNamespace}` : projName;
        }
    }

    // ───────────────────────────────────────────────────
    // File Operations: Delete, Cut, Copy, Paste
    // ───────────────────────────────────────────────────

    public async deleteFile(targetPath: string): Promise<void> {
        const uri = vscode.Uri.file(targetPath);
        const confirm = await vscode.window.showWarningMessage(
            `Are you sure you want to delete '${path.basename(targetPath)}'?`,
            { modal: true },
            'Move to Trash'
        );

        if (confirm === 'Move to Trash') {
            try {
                await vscode.workspace.fs.delete(uri, { useTrash: true, recursive: true });
                vscode.commands.executeCommand('peras.solutionExplorer.refresh');
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to delete: ${err.message}`);
            }
        }
    }

    public cutFile(targetPath: string): void {
        this.clipboardPath = targetPath;
        this.clipboardAction = 'cut';
        vscode.window.setStatusBarMessage(`Cut: ${path.basename(targetPath)}`, 3000);
    }

    public copyFile(targetPath: string): void {
        this.clipboardPath = targetPath;
        this.clipboardAction = 'copy';
        vscode.window.setStatusBarMessage(`Copied: ${path.basename(targetPath)}`, 3000);
    }

    public async pasteFile(targetDir: string): Promise<void> {
        if (!this.clipboardPath || !this.clipboardAction) {
            vscode.window.showInformationMessage('Clipboard is empty.');
            return;
        }

        const sourcePath = this.clipboardPath;
        if (!fs.existsSync(sourcePath)) {
            vscode.window.showErrorMessage('Source file or folder no longer exists.');
            this.clipboardPath = undefined;
            this.clipboardAction = undefined;
            return;
        }

        const baseName = path.basename(sourcePath);
        let destPath = path.join(targetDir, baseName);
        const sourceUri = vscode.Uri.file(sourcePath);

        // Prevent pasting into itself
        if (targetDir.startsWith(sourcePath)) {
            vscode.window.showErrorMessage('Cannot paste a folder into itself.');
            return;
        }

        if (fs.existsSync(destPath)) {
            // If copying, maybe suggest a new name. If cutting, ask to overwrite.
            const action = this.clipboardAction === 'cut' ? 'Overwrite' : 'Rename';
            const choice = await vscode.window.showWarningMessage(
                `A file or folder named '${baseName}' already exists in the destination.`,
                action, 'Cancel'
            );

            if (choice === 'Cancel' || !choice) {
                return;
            }

            if (choice === 'Rename') {
                const parsed = path.parse(baseName);
                let counter = 1;
                while (fs.existsSync(destPath)) {
                    destPath = path.join(targetDir, `${parsed.name} (${counter})${parsed.ext}`);
                    counter++;
                }
            } else if (choice === 'Overwrite') {
                await vscode.workspace.fs.delete(vscode.Uri.file(destPath), { useTrash: true, recursive: true });
            }
        }

        const destUri = vscode.Uri.file(destPath);
        try {
            if (this.clipboardAction === 'cut') {
                await vscode.workspace.fs.rename(sourceUri, destUri, { overwrite: true });
                this.clipboardPath = undefined; // clear clipboard after cut
                this.clipboardAction = undefined;
            } else {
                await vscode.workspace.fs.copy(sourceUri, destUri, { overwrite: true });
            }
            vscode.commands.executeCommand('peras.solutionExplorer.refresh');
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to paste: ${err.message}`);
        }
    }
}
