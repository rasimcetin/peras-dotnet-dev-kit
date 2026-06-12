import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as child_process from 'child_process';
import { DotnetCli } from '../projectManager/dotnetCli';

export class ProfilerManager {
    private readonly cli: DotnetCli;
    private readonly outputChannel: vscode.OutputChannel;

    constructor(cli: DotnetCli, outputChannel?: vscode.OutputChannel) {
        this.cli = cli;
        this.outputChannel = outputChannel || vscode.window.createOutputChannel('Peras .NET Dev Kit');
    }

    public async installDotnetCounters(): Promise<void> {
        return vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Installing dotnet-counters...',
            cancellable: false
        }, async () => {
            await this.cli.exec(['tool', 'install', '-g', 'dotnet-counters'], undefined);
        });
    }

    public async checkDotnetCountersInstalled(): Promise<boolean> {
        try {
            const res = await this.cli.exec(['counters', '--version'], undefined);
            return res.exitCode === 0;
        } catch {
            return false;
        }
    }

    public async listProcesses(): Promise<{pid: number, name: string}[]> {
        try {
            // dotnet-counters ps outputs a list of processes
            const res = await this.cli.exec(['counters', 'ps'], undefined);
            const lines = res.stdout.split('\n');
            const processes: {pid: number, name: string}[] = [];
            
            // Output format varies, usually: 
            // 1234 dotnet     C:\Program Files\dotnet\dotnet.exe
            // Skip the first line if it's headers
            for (const line of lines) {
                const match = line.trim().match(/^(\d+)\s+(.+)$/);
                if (match) {
                    processes.push({
                        pid: parseInt(match[1]),
                        name: match[2].trim()
                    });
                }
            }
            return processes;
        } catch (err: any) {
            this.outputChannel.appendLine(`Failed to list processes: ${err.message || err}`);
            return [];
        }
    }

    public async collectMetrics(
        pid: number,
        durationSeconds: number,
        projectPath: string
    ): Promise<string | null> {
        const isInstalled = await this.checkDotnetCountersInstalled();
        if (!isInstalled) {
            const install = await vscode.window.showErrorMessage(
                'The dotnet-counters tool is not installed. Would you like to install it globally?',
                'Install'
            );
            if (install === 'Install') {
                await this.installDotnetCounters();
            } else {
                return null;
            }
        }

        const cwd = path.dirname(projectPath);
        const outputFile = path.join(cwd, `counters_${pid}_${Date.now()}.json`);

        return vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Collecting metrics from PID ${pid} for ${durationSeconds} seconds...`,
            cancellable: false
        }, async () => {
            try {
                // Run collect
                // Note: collect blocks for durationSeconds
                await this.cli.exec([
                    'counters', 'collect',
                    '-p', pid.toString(),
                    '--format', 'json',
                    '--output', outputFile,
                    '--counters', 'System.Runtime',
                    '--duration', durationSeconds.toString()
                ], cwd);

                if (fs.existsSync(outputFile)) {
                    const content = fs.readFileSync(outputFile, 'utf-8');
                    fs.unlinkSync(outputFile); // Clean up
                    return content;
                }
                return null;
            } catch (err: any) {
                this.outputChannel.appendLine(`Failed to collect metrics: ${err.message || err}`);
                vscode.window.showErrorMessage(`Failed to collect metrics. Is the process still running?`);
                return null;
            }
        });
    }
}
