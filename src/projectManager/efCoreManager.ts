import * as vscode from 'vscode';
import { DotnetCli } from './dotnetCli';

export class EfCoreManager {
    constructor(private readonly dotnetCli: DotnetCli, private readonly outputChannel: vscode.OutputChannel) {}

    public async addMigration(projectPath: string, migrationName: string): Promise<void> {
        this.outputChannel.appendLine(`[EF Core] Adding migration '${migrationName}' to ${projectPath}...`);
        await this.dotnetCli.exec(['ef', 'migrations', 'add', migrationName, '--project', projectPath]);
    }

    public async removeMigration(projectPath: string): Promise<void> {
        this.outputChannel.appendLine(`[EF Core] Removing last migration from ${projectPath}...`);
        await this.dotnetCli.exec(['ef', 'migrations', 'remove', '--project', projectPath]);
    }

    public async updateDatabase(projectPath: string): Promise<void> {
        this.outputChannel.appendLine(`[EF Core] Updating database for ${projectPath}...`);
        await this.dotnetCli.exec(['ef', 'database', 'update', '--project', projectPath]);
    }
}
