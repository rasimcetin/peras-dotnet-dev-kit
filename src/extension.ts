import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

// Imports
import { ConfigManager } from './config/configManager';
import { DotnetCli } from './projectManager/dotnetCli';
import { TemplateManager } from './projectManager/templateManager';
import { ProjectManager } from './projectManager/projectManager';
import { EfCoreManager } from './projectManager/efCoreManager';
import { DebugManager } from './projectManager/debugManager';
import { StatusBarManager } from './ui/statusBarManager';
import { WelcomeViewProvider } from './ui/welcomeView';
import { SolutionExplorerProvider } from './solutionExplorer/solutionExplorerProvider';
import { ProjectParser } from './solutionExplorer/projectParser';
import {
    SolutionTreeItem,
    SolutionItem,
    ProjectItem,
    FolderItem,
    FileItem,
    PackageReferenceItem,
    ProjectReferenceItem
} from './solutionExplorer/treeItems';
import { NuGetCacheReader } from './nuget/nugetCacheReader';
import { NuGetManager } from './nuget/nugetManager';
import { NuGetWebviewPanel } from './nuget/nugetWebview';
import { DotnetBuildTaskProvider } from './build/buildTaskProvider';
import { HotReloadManager } from './build/hotReloadManager';
import { DotnetDebugConfigProvider } from './debug/debugConfigProvider';
import { DotnetDebugAdapterFactory } from './debug/debugAdapterFactory';
import { CSharpCompletionProvider } from './intellisense/completionProvider';
import { CSharpHoverProvider } from './intellisense/hoverProvider';
import {
    CSharpDocumentSymbolProvider,
    CSharpWorkspaceSymbolProvider
} from './intellisense/symbolProvider';
import {
    CSharpDefinitionProvider,
    CSharpReferenceProvider
} from './intellisense/definitionProvider';
import { CSharpRenameProvider } from './intellisense/renameProvider';
import { DiagnosticsProvider } from './analysis/diagnosticsProvider';
import { CSharpAnalyzer } from './analysis/csharpAnalyzer';
import { CSharpCodeActionProvider } from './analysis/codeActionProvider';
import { TestExplorerProvider } from './testing/testExplorerProvider';
import { ScaffoldManager } from './scaffolding/scaffoldManager';
import { ScaffoldWebviewPanel } from './scaffolding/scaffoldWebview';
import { PublishManager } from './build/publishManager';
import { PublishWebviewPanel } from './build/publishWebview';
import { ProfilerManager } from './diagnostics/profilerManager';
import { ProfilerWebviewPanel } from './diagnostics/profilerWebview';

export async function activate(context: vscode.ExtensionContext) {
    const outputChannel = vscode.window.createOutputChannel('Peras .NET Dev Kit');
    context.subscriptions.push(outputChannel);
    outputChannel.show(true);
    outputChannel.appendLine('Activating Peras .NET Dev Kit...');

    // 1. Core Services
    const dotnetCli = new DotnetCli(outputChannel);
    const templateManager = new TemplateManager();
    const projectManager = new ProjectManager(dotnetCli, templateManager);
    const efCoreManager = new EfCoreManager(dotnetCli, outputChannel);
    const debugManager = new DebugManager(dotnetCli);
    const scaffoldManager = new ScaffoldManager(dotnetCli, outputChannel);
    const publishManager = new PublishManager(dotnetCli, outputChannel);
    const profilerManager = new ProfilerManager(dotnetCli, outputChannel);

    // 2. UI & Status Bar
    const statusBarManager = new StatusBarManager(dotnetCli);
    context.subscriptions.push(statusBarManager);

    // 3. Solution Explorer
    const solutionExplorerProvider = new SolutionExplorerProvider(context, outputChannel);
    const treeView = vscode.window.createTreeView('perasSolutionExplorer', {
        treeDataProvider: solutionExplorerProvider,
        showCollapseAll: true
    });
    context.subscriptions.push(treeView);

    // 4. Welcome Webview
    const welcomeProvider = new WelcomeViewProvider(context.extensionUri, context.globalState, dotnetCli);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(WelcomeViewProvider.viewType, welcomeProvider)
    );

    // 5. NuGet Services
    const nugetCacheReader = new NuGetCacheReader(outputChannel);
    // Adapter mapping dotnetCli to IDotnetCli expected by NuGetManager
    const dotnetCliAdapter = {
        execute: async (args: string[], cwd?: string) => {
            const res = await dotnetCli.exec(args, cwd);
            if (res.exitCode !== 0) {
                throw new Error(res.stderr || `Command failed with exit code ${res.exitCode}`);
            }
            return res.stdout;
        }
    };
    const nugetManager = new NuGetManager(dotnetCliAdapter, nugetCacheReader, outputChannel);

    // 6. Hot Reload Manager
    const hotReloadManager = new HotReloadManager(
        { getDotnetPath: () => ConfigManager.getDotnetPath() },
        (active, name) => statusBarManager.setHotReloadActive(active)
    );
    context.subscriptions.push(hotReloadManager);

    // 7. Diagnostics and Code Analysis
    const diagnosticsProvider = new DiagnosticsProvider();
    context.subscriptions.push(diagnosticsProvider);

    const csharpAnalyzer = new CSharpAnalyzer();

    // Register offline language providers
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider('csharp', new CSharpCompletionProvider(), '.', ' ')
    );
    context.subscriptions.push(
        vscode.languages.registerHoverProvider('csharp', new CSharpHoverProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerDocumentSymbolProvider('csharp', new CSharpDocumentSymbolProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerWorkspaceSymbolProvider(new CSharpWorkspaceSymbolProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerDefinitionProvider('csharp', new CSharpDefinitionProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerReferenceProvider('csharp', new CSharpReferenceProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerRenameProvider('csharp', new CSharpRenameProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider('csharp', new CSharpCodeActionProvider(), {
            providedCodeActionKinds: CSharpCodeActionProvider.providedCodeActionKinds
        })
    );

    // 8. Test Explorer
    const testExplorerProvider = new TestExplorerProvider(dotnetCli);
    context.subscriptions.push(testExplorerProvider);

    // 9. Build Task Provider
    context.subscriptions.push(
        vscode.tasks.registerTaskProvider('peras-dotnet', new DotnetBuildTaskProvider())
    );

    // 10. Debug Config & Adapter
    context.subscriptions.push(
        vscode.debug.registerDebugConfigurationProvider('peras-coreclr', new DotnetDebugConfigProvider())
    );
    context.subscriptions.push(
        vscode.debug.registerDebugAdapterDescriptorFactory('peras-coreclr', new DotnetDebugAdapterFactory())
    );

    // Helper: Run analyzer on document
    const runAnalyzerOnDoc = (document: vscode.TextDocument) => {
        if (document.languageId !== 'csharp') {
            return;
        }
        if (!vscode.workspace.getConfiguration('peras').get<boolean>('diagnosticsOnSave', true)) {
            return;
        }
        const customDiagnostics = csharpAnalyzer.analyze(document);
        diagnosticsProvider.addCustomDiagnostics(document.uri, customDiagnostics);
    };

    // Document listeners for offline analyzer
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument(runAnalyzerOnDoc)
    );
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(runAnalyzerOnDoc)
    );

    // Run analyzer on currently active document if C#
    if (vscode.window.activeTextEditor) {
        runAnalyzerOnDoc(vscode.window.activeTextEditor.document);
    }
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor) {
                runAnalyzerOnDoc(editor.document);
            }
        })
    );

    // ─── COMMAND REGISTRATIONS ────────────────────────────────────────────────

    // peras.showSdkInfo
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.showSdkInfo', async () => {
            try {
                const version = await dotnetCli.getVersion();
                const sdks = await dotnetCli.getSdkVersions();
                const runtimes = await dotnetCli.getRuntimes();

                const infoMsg = `.NET SDK Version: ${version}\n\nInstalled SDKs:\n${sdks.join('\n')}\n\nInstalled Runtimes:\n${runtimes.join('\n')}`;
                vscode.window.showInformationMessage('.NET SDK Information', { modal: true, detail: infoMsg });
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to retrieve .NET SDK info: ${err.message || err}`);
            }
        })
    );

    // peras.newProject
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.newProject', () => projectManager.createNewProject())
    );

    // peras.newSolution
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.newSolution', () => projectManager.createNewSolution())
    );

    // peras.build
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.build', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }

            statusBarManager.setBuildStatus('building');
            const config = statusBarManager.getConfiguration();
            const fw = statusBarManager.getTargetFramework();

            try {
                const result = await dotnetCli.build(projPath, config, fw);
                diagnosticsProvider.parseBuildOutput(result.stdout + '\n' + result.stderr);
                if (result.success) {
                    statusBarManager.setBuildStatus('success');
                    vscode.window.showInformationMessage(`Build succeeded for: ${path.basename(projPath)}`);
                } else {
                    statusBarManager.setBuildStatus('error');
                    vscode.window.showErrorMessage(`Build failed for: ${path.basename(projPath)}. Check problems.`);
                }
            } catch (err: any) {
                statusBarManager.setBuildStatus('error');
                vscode.window.showErrorMessage(`Build error: ${err.message || err}`);
            }
        })
    );

    // peras.buildSolution
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.buildSolution', async () => {
            const slnPath = solutionExplorerProvider.getSolutionPath();
            if (!slnPath) {
                vscode.window.showErrorMessage('No solution file currently loaded.');
                return;
            }

            statusBarManager.setBuildStatus('building');
            const config = statusBarManager.getConfiguration();

            try {
                const result = await dotnetCli.build(slnPath, config);
                diagnosticsProvider.parseBuildOutput(result.stdout + '\n' + result.stderr);
                if (result.success) {
                    statusBarManager.setBuildStatus('success');
                    vscode.window.showInformationMessage(`Solution build succeeded.`);
                } else {
                    statusBarManager.setBuildStatus('error');
                    vscode.window.showErrorMessage(`Solution build failed. Check problems.`);
                }
            } catch (err: any) {
                statusBarManager.setBuildStatus('error');
                vscode.window.showErrorMessage(`Solution build error: ${err.message || err}`);
            }
        })
    );

    // peras.run
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.run', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }
            const config = statusBarManager.getConfiguration();
            await dotnetCli.run(projPath, config);
        })
    );

    // peras.runWithHotReload
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.runWithHotReload', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }
            const config = statusBarManager.getConfiguration();
            await hotReloadManager.start(projPath, config);
        })
    );

    // peras.stopHotReload
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.stopHotReload', () => {
            hotReloadManager.stop();
            vscode.window.showInformationMessage('Hot Reload watch process stopped.');
        })
    );

    // peras.clean
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.clean', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Cleaning project "${path.basename(projPath)}"...`,
                cancellable: false
            }, async () => {
                await dotnetCli.clean(projPath);
            });
            vscode.window.showInformationMessage('Clean completed.');
        })
    );

    // peras.restore
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.restore', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Restoring packages for "${path.basename(projPath)}"...`,
                cancellable: false
            }, async () => {
                await dotnetCli.restore(projPath);
            });
            vscode.window.showInformationMessage('Restore completed.');
        })
    );

    // peras.publish
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.publish', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }

            PublishWebviewPanel.createOrShow(context.extensionUri, projPath, publishManager, dotnetCli);
        })
    );

    // peras.format
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.format', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Formatting code for "${path.basename(projPath)}"...`,
                cancellable: false
            }, async () => {
                await dotnetCli.format(projPath);
            });
            vscode.window.showInformationMessage('Code formatting completed.');
        })
    );

    // peras.nugetManager
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.nugetManager', (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('Please select a project node or set a startup project first.');
                return;
            }
            NuGetWebviewPanel.createOrShow(context.extensionUri, projPath, nugetManager);
        })
    );

    // peras.addFolder
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.addFolder', (item?: SolutionItem | FolderItem | ProjectItem) => {
            const targetDir = item instanceof SolutionItem ? path.dirname(item.solutionPath) :
                             (item instanceof FolderItem ? item.folderPath : 
                             (item instanceof ProjectItem ? path.dirname(item.projectPath) : undefined));
            if (!targetDir) {
                vscode.window.showErrorMessage('Target directory could not be resolved from selection.');
                return;
            }
            projectManager.addFolder(targetDir);
        })
    );

    // peras.addFile
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.addFile', (item?: FolderItem | ProjectItem) => {
            const targetDir = item instanceof FolderItem ? item.folderPath : 
                             (item instanceof ProjectItem ? path.dirname(item.projectPath) : undefined);
            if (!targetDir) {
                vscode.window.showErrorMessage('Target directory could not be resolved from selection.');
                return;
            }
            projectManager.addNewFile(targetDir);
        })
    );

    // peras.addClass
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.addClass', (item?: FolderItem | ProjectItem) => {
            const targetDir = item instanceof FolderItem ? item.folderPath : 
                             (item instanceof ProjectItem ? path.dirname(item.projectPath) : undefined);
            if (!targetDir) {
                vscode.window.showErrorMessage('Target directory could not be resolved.');
                return;
            }
            projectManager.addClass(targetDir);
        })
    );

    // peras.addInterface
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.addInterface', (item?: FolderItem | ProjectItem) => {
            const targetDir = item instanceof FolderItem ? item.folderPath : 
                             (item instanceof ProjectItem ? path.dirname(item.projectPath) : undefined);
            if (!targetDir) {
                vscode.window.showErrorMessage('Target directory could not be resolved.');
                return;
            }
            projectManager.addInterface(targetDir);
        })
    );

    // peras.scaffold
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.scaffold', (item?: FolderItem | ProjectItem) => {
            const targetDir = item instanceof FolderItem ? item.folderPath : 
                             (item instanceof ProjectItem ? path.dirname(item.projectPath) : undefined);
            
            let current: any = item;
            while (current && !(current instanceof ProjectItem)) {
                current = current.parent;
            }
            const projectPath = current?.projectPath;

            if (!targetDir || !projectPath) {
                vscode.window.showErrorMessage('Target directory or project could not be resolved.');
                return;
            }
            
            ScaffoldWebviewPanel.createOrShow(context.extensionUri, projectPath, targetDir, scaffoldManager);
        })
    );

    // File Operations: delete, cut, copy, paste
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.deleteFile', (item?: any) => {
            let targetPath = item?.folderPath || item?.filePath;
            if (!targetPath && item?.resourceUri) targetPath = item.resourceUri.fsPath;
            if (!targetPath) return;
            projectManager.deleteFile(targetPath);
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('peras.cutFile', (item?: any) => {
            let targetPath = item?.folderPath || item?.filePath;
            if (!targetPath && item?.resourceUri) targetPath = item.resourceUri.fsPath;
            if (!targetPath) return;
            projectManager.cutFile(targetPath);
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('peras.copyFile', (item?: any) => {
            let targetPath = item?.folderPath || item?.filePath;
            if (!targetPath && item?.resourceUri) targetPath = item.resourceUri.fsPath;
            if (!targetPath) return;
            projectManager.copyFile(targetPath);
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('peras.pasteFile', (item?: any) => {
            const targetDir = item instanceof FolderItem ? item.folderPath : 
                             (item instanceof ProjectItem ? path.dirname(item.projectPath) : undefined);
            if (!targetDir) {
                vscode.window.showErrorMessage('Please select a folder or project to paste into.');
                return;
            }
            projectManager.pasteFile(targetDir);
        })
    );

    // peras.selectConfiguration
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.selectConfiguration', async () => {
            const configs = ['Debug', 'Release'];
            const selected = await vscode.window.showQuickPick(configs, {
                placeHolder: 'Select active build configuration',
                ignoreFocusOut: true
            });
            if (selected) {
                statusBarManager.setConfiguration(selected);
                vscode.window.showInformationMessage(`Active configuration changed to: ${selected}`);
            }
        })
    );

    // peras.selectTargetFramework
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.selectTargetFramework', async () => {
            const frameworks = ConfigManager.getTargetFrameworks();
            if (frameworks.length === 0) {
                vscode.window.showWarningMessage('No target frameworks defined in settings.');
                return;
            }
            const selected = await vscode.window.showQuickPick(frameworks, {
                placeHolder: 'Select active target framework',
                ignoreFocusOut: true
            });
            if (selected) {
                statusBarManager.setTargetFramework(selected);
                vscode.window.showInformationMessage(`Active framework changed to: ${selected}`);
            }
        })
    );

    // peras.addProjectReference
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.addProjectReference', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected.');
                return;
            }

            const allCsprojs = await vscode.workspace.findFiles('**/*.csproj', '**/bin/**,**/obj/**,**/node_modules/**');
            const otherCsprojs = allCsprojs.filter(uri => uri.fsPath !== projPath);
            if (otherCsprojs.length === 0) {
                vscode.window.showInformationMessage('No other C# projects found in the workspace.');
                return;
            }

            const selected = await vscode.window.showQuickPick(
                otherCsprojs.map(uri => ({
                    label: path.basename(uri.fsPath),
                    description: vscode.workspace.asRelativePath(uri),
                    value: uri.fsPath
                })),
                { placeHolder: 'Select project to reference', ignoreFocusOut: true }
            );

            if (selected) {
                try {
                    await dotnetCli.addReference(projPath, selected.value);
                    vscode.window.showInformationMessage(`Added reference to: ${selected.label}`);
                    solutionExplorerProvider.refresh();
                } catch (err: any) {
                    vscode.window.showErrorMessage(`Failed to add project reference: ${err.message || err}`);
                }
            }
        })
    );

    // peras.removeProjectReference
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.removeProjectReference', async (item?: ProjectReferenceItem) => {
            let projectPath: string | undefined;
            let referencePath: string | undefined;

            if (item instanceof ProjectReferenceItem) {
                referencePath = item.referencePath;
                let current: any = item;
                while (current && !(current instanceof ProjectItem)) {
                    current = current.parent;
                }
                projectPath = current?.projectPath;
            }

            if (!projectPath) {
                const startup = solutionExplorerProvider.getStartupProject();
                if (startup) {
                    projectPath = startup.projectPath;
                }
            }

            if (!projectPath) {
                vscode.window.showErrorMessage('No active project found.');
                return;
            }

            try {
                if (!referencePath) {
                    const projData = await ProjectParser.parse(projectPath);
                    if (projData.projectReferences.length === 0) {
                        vscode.window.showInformationMessage('No project references found.');
                        return;
                    }
                    const selected = await vscode.window.showQuickPick<any>(
                        projData.projectReferences.map(r => ({
                            label: path.basename(r.path),
                            description: r.path,
                            value: r.absolutePath
                        })),
                        { placeHolder: 'Select project reference to remove', ignoreFocusOut: true }
                    );
                    if (selected) {
                        referencePath = selected.value;
                    }
                }

                if (referencePath) {
                    await dotnetCli.removeReference(projectPath, referencePath);
                    vscode.window.showInformationMessage('Project reference removed successfully.');
                    solutionExplorerProvider.refresh();
                }
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to remove project reference: ${err.message || err}`);
            }
        })
    );

    // peras.addNuGetPackage
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.addNuGetPackage', (item?: ProjectItem) => {
            vscode.commands.executeCommand('peras.nugetManager', item);
        })
    );

    // peras.removeNuGetPackage
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.removeNuGetPackage', async (item?: PackageReferenceItem) => {
            let projectPath: string | undefined;
            let packageId: string | undefined;

            if (item instanceof PackageReferenceItem) {
                packageId = item.packageName;
                let current: any = item;
                while (current && !(current instanceof ProjectItem)) {
                    current = current.parent;
                }
                projectPath = current?.projectPath;
            }

            if (!projectPath) {
                const startup = solutionExplorerProvider.getStartupProject();
                if (startup) {
                    projectPath = startup.projectPath;
                }
            }

            if (!projectPath) {
                vscode.window.showErrorMessage('No active project found.');
                return;
            }

            try {
                if (!packageId) {
                    const installed = await nugetManager.getInstalledPackages(projectPath);
                    if (installed.length === 0) {
                        vscode.window.showInformationMessage('No NuGet packages installed.');
                        return;
                    }
                    const selected = await vscode.window.showQuickPick(
                        installed.map(p => ({
                            label: p.name,
                            description: p.resolvedVersion,
                            value: p.name
                        })),
                        { placeHolder: 'Select package to remove', ignoreFocusOut: true }
                    );
                    if (selected) {
                        packageId = selected.value;
                    }
                }

                if (packageId) {
                    await vscode.window.withProgress({
                        location: vscode.ProgressLocation.Notification,
                        title: `Removing NuGet Package ${packageId}...`,
                        cancellable: false
                    }, async () => {
                        await nugetManager.removePackage(projectPath!, packageId!);
                    });
                    solutionExplorerProvider.refresh();
                }
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to remove NuGet package: ${err.message || err}`);
            }
        })
    );

    // peras.debug.generateLaunchJson
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.debug.generateLaunchJson', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected or set as startup project.');
                return;
            }

            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders || workspaceFolders.length === 0) {
                return;
            }

            const vscodeDir = path.join(workspaceFolders[0].uri.fsPath, '.vscode');
            const launchPath = path.join(vscodeDir, 'launch.json');

            try {
                fs.mkdirSync(vscodeDir, { recursive: true });

                const provider = new DotnetDebugConfigProvider();
                const folder = workspaceFolders[0];
                const resolvedConfigs = await provider.provideDebugConfigurations(folder);

                const launchJson = {
                    version: '0.2.0',
                    configurations: resolvedConfigs
                };

                fs.writeFileSync(launchPath, JSON.stringify(launchJson, null, 4), 'utf8');
                vscode.window.showInformationMessage('launch.json created/updated in .vscode/ folder.');
                
                const doc = await vscode.workspace.openTextDocument(launchPath);
                await vscode.window.showTextDocument(doc);
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to generate launch.json: ${err.message || err}`);
            }
        })
    );

    // peras.test.runAll
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.test.runAll', () => {
            testExplorerProvider.discoverTests();
        })
    );

    // peras.test.debug
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.test.debug', () => {
            vscode.commands.executeCommand('testing.runRequest', {
                profile: {
                    kind: vscode.TestRunProfileKind.Debug
                }
            });
        })
    );

    // peras.solutionExplorer.addProject
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.solutionExplorer.addProject', async (item?: SolutionItem) => {
            const slnPath = item?.solutionPath || solutionExplorerProvider.getSolutionPath();
            if (!slnPath) {
                vscode.window.showErrorMessage('No solution file currently loaded.');
                return;
            }

            const uris = await vscode.window.showOpenDialog({
                canSelectFiles: true,
                canSelectFolders: false,
                canSelectMany: false,
                openLabel: 'Add Project to Solution',
                filters: {
                    'Project Files': ['csproj']
                }
            });

            if (uris && uris.length > 0) {
                const csprojPath = uris[0].fsPath;
                try {
                    await vscode.window.withProgress({
                        location: vscode.ProgressLocation.Notification,
                        title: `Adding project to solution...`,
                        cancellable: false
                    }, async () => {
                        await dotnetCli.exec(['sln', slnPath, 'add', csprojPath]);
                    });
                    vscode.window.showInformationMessage(`Project added to solution successfully.`);
                    solutionExplorerProvider.refresh();
                } catch (err: any) {
                    vscode.window.showErrorMessage(`Failed to add project to solution: ${err.message || err}`);
                }
            }
        })
    );

    // peras.solutionExplorer.addNewProject
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.solutionExplorer.addNewProject', async (item?: SolutionItem) => {
            const slnPath = item?.solutionPath || solutionExplorerProvider.getSolutionPath();
            if (!slnPath) {
                vscode.window.showErrorMessage('No solution file currently loaded.');
                return;
            }
            await projectManager.createNewProject(slnPath);
        })
    );

    // peras.solutionExplorer.removeProject
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.solutionExplorer.removeProject', async (item?: ProjectItem) => {
            const slnPath = solutionExplorerProvider.getSolutionPath();
            if (!slnPath) {
                vscode.window.showErrorMessage('No solution file currently loaded.');
                return;
            }

            let projectPath = item?.projectPath;
            if (!projectPath) {
                projectPath = solutionExplorerProvider.getStartupProject()?.projectPath;
            }

            if (!projectPath) {
                vscode.window.showErrorMessage('No project selected to remove.');
                return;
            }

            const projectName = path.basename(projectPath);
            const confirm = await vscode.window.showWarningMessage(
                `Are you sure you want to remove project "${projectName}" from the solution?`,
                { modal: true },
                'Yes',
                'No'
            );

            if (confirm === 'Yes') {
                try {
                    await vscode.window.withProgress({
                        location: vscode.ProgressLocation.Notification,
                        title: `Removing project from solution...`,
                        cancellable: false
                    }, async () => {
                        await dotnetCli.exec(['sln', slnPath, 'remove', projectPath!]);
                    });
                    vscode.window.showInformationMessage(`Project "${projectName}" removed from solution.`);
                    solutionExplorerProvider.refresh();
                } catch (err: any) {
                    vscode.window.showErrorMessage(`Failed to remove project: ${err.message || err}`);
                }
            }
        })
    );

    // peras.showWelcome
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.showWelcome', () => {
            vscode.commands.executeCommand('workbench.view.extension.peras-explorer');
        })
    );

    // peras.ef.addMigration
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.ef.addMigration', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected.');
                return;
            }
            const migrationName = await vscode.window.showInputBox({ prompt: 'Enter Migration Name (e.g. InitialCreate)' });
            if (migrationName) {
                try {
                    await efCoreManager.addMigration(projPath, migrationName);
                    vscode.window.showInformationMessage(`Migration '${migrationName}' added successfully.`);
                } catch (e: any) {
                    vscode.window.showErrorMessage(`Failed to add migration: ${e.message || e}`);
                }
            }
        })
    );

    // peras.ef.updateDatabase
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.ef.updateDatabase', async (item?: ProjectItem) => {
            const projPath = item?.projectPath || solutionExplorerProvider.getStartupProject()?.projectPath;
            if (!projPath) {
                vscode.window.showErrorMessage('No project selected.');
                return;
            }
            try {
                await efCoreManager.updateDatabase(projPath);
                vscode.window.showInformationMessage('Database updated successfully.');
            } catch (e: any) {
                vscode.window.showErrorMessage(`Failed to update database: ${e.message || e}`);
            }
        })
    );

    // peras.debugProject
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.debugProject', async (item?: ProjectItem) => {
            const projectToDebug = item || solutionExplorerProvider.getStartupProject();
            if (!projectToDebug) {
                vscode.window.showErrorMessage('No project selected or startup project set.');
                return;
            }
            await debugManager.startDebugging(projectToDebug);
        })
    );

    // peras.debug.generateLaunchJson
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.debug.generateLaunchJson', async (item?: ProjectItem) => {
            const projectToDebug = item || solutionExplorerProvider.getStartupProject();
            if (!projectToDebug) {
                vscode.window.showErrorMessage('No project selected.');
                return;
            }
            await debugManager.generateLaunchJson(projectToDebug);
        })
    );

    // peras.diagnostics.profiler
    context.subscriptions.push(
        vscode.commands.registerCommand('peras.diagnostics.profiler', async (item?: ProjectItem) => {
            const projectToProfile = item || solutionExplorerProvider.getStartupProject();
            if (!projectToProfile) {
                vscode.window.showErrorMessage('No project selected.');
                return;
            }
            ProfilerWebviewPanel.createOrShow(context.extensionUri, projectToProfile.projectPath, profilerManager);
        })
    );

    // Initialize async services in the background, not blocking activate()
    (async () => {
        outputChannel.appendLine('[Activation] Starting Peras .NET Dev Kit background initialization...');

        // Check if dotnet is installed
        outputChannel.appendLine('[Activation] Checking if .NET CLI ("dotnet") is installed...');
        const isInstalled = await dotnetCli.isInstalled();
        outputChannel.appendLine(`[Activation] .NET CLI check completed. Installed: ${isInstalled}`);
        if (!isInstalled) {
            vscode.window.showErrorMessage(
                'The .NET CLI ("dotnet") was not found. Please ensure the .NET SDK is installed and on your system PATH.'
            );
        }

        // Initialize status bar
        outputChannel.appendLine('[Activation] Initializing Status Bar...');
        await statusBarManager.initialize();
        outputChannel.appendLine('[Activation] Status Bar initialization completed.');

        // Run auto-detect
        outputChannel.appendLine('[Activation] Running Solution Explorer auto-detect...');
        await solutionExplorerProvider.autoDetect();
        outputChannel.appendLine('[Activation] Solution Explorer auto-detect completed.');

        // Initialize Test Explorer
        outputChannel.appendLine('[Activation] Initializing Test Explorer...');
        await testExplorerProvider.initialize();
        outputChannel.appendLine('[Activation] Test Explorer initialization completed.');

        outputChannel.appendLine('[Activation] Background initialization finished successfully.');
    })().catch(err => {
        outputChannel.appendLine(`Error during background activation initialization: ${err.message || err}`);
    });

    outputChannel.appendLine('Peras .NET Dev Kit extension activated successfully.');
}

export function deactivate() {
    // Cleanup on deactivate
}
