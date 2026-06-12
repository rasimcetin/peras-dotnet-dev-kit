import * as vscode from 'vscode';
import * as path from 'path';
import { DotnetCli } from '../projectManager/dotnetCli';

export class ScaffoldManager {
    private readonly cli: DotnetCli;
    private readonly outputChannel: vscode.OutputChannel;

    constructor(cli: DotnetCli, outputChannel?: vscode.OutputChannel) {
        this.cli = cli;
        this.outputChannel = outputChannel || vscode.window.createOutputChannel('Peras .NET Dev Kit');
    }

    public async runScaffold(
        projectPath: string,
        targetFolder: string,
        generator: string, // e.g. 'controller', 'razorpage'
        name: string,
        modelClass?: string,
        dbContext?: string,
        useAsync: boolean = true,
        apiController: boolean = false
    ): Promise<void> {
        const cwd = path.dirname(projectPath);
        
        // Base command
        const args = ['aspnet-codegenerator', generator, '-name', name];

        // Output directory relative to project
        const relativeTarget = path.relative(cwd, targetFolder);
        if (relativeTarget && relativeTarget !== '') {
            args.push('-outDir', relativeTarget);
        }

        if (modelClass) {
            args.push('-m', modelClass);
        }

        if (dbContext) {
            args.push('-dc', dbContext);
        }

        if (useAsync) {
            args.push('-async');
        }

        if (apiController && generator === 'controller') {
            args.push('-api');
        }

        try {
            this.outputChannel.appendLine(`Running scaffold: dotnet ${args.join(' ')}`);
            await this.cli.exec(args, cwd);
            vscode.window.showInformationMessage(`Successfully scaffolded ${name}.`);
        } catch (err: any) {
            this.outputChannel.appendLine(`Scaffolding failed: ${err}`);
            
            // Check if dotnet-aspnet-codegenerator is installed
            if (err.message && err.message.includes('No executable found matching command "dotnet-aspnet-codegenerator"')) {
                const install = await vscode.window.showErrorMessage(
                    'The dotnet-aspnet-codegenerator tool is not installed. Would you like to install it globally?',
                    'Install'
                );
                if (install === 'Install') {
                    await this.installCodeGenerator();
                    // Retry once
                    await this.cli.exec(args, cwd);
                    vscode.window.showInformationMessage(`Successfully scaffolded ${name} after installing the tool.`);
                }
            } else {
                vscode.window.showErrorMessage(`Scaffolding failed. Check the output channel. Error: ${err.message || err}`);
            }
        }
    }

    private async installCodeGenerator(): Promise<void> {
        return vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Installing dotnet-aspnet-codegenerator...',
            cancellable: false
        }, async () => {
            await this.cli.exec(['tool', 'install', '-g', 'dotnet-aspnet-codegenerator'], undefined);
        });
    }
}
