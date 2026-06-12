import * as vscode from 'vscode';
import * as path from 'path';
import { PublishManager, PublishProfile } from './publishManager';
import { DotnetCli } from '../projectManager/dotnetCli';

export class PublishWebviewPanel {
    public static currentPanel: PublishWebviewPanel | undefined;
    private static readonly viewType = 'perasPublish';

    private readonly panel: vscode.WebviewPanel;
    private readonly extensionUri: vscode.Uri;
    private readonly projectPath: string;
    private readonly publishManager: PublishManager;
    private readonly cli: DotnetCli;
    private disposables: vscode.Disposable[] = [];

    public static createOrShow(
        extensionUri: vscode.Uri,
        projectPath: string,
        publishManager: PublishManager,
        cli: DotnetCli
    ): PublishWebviewPanel {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

        if (PublishWebviewPanel.currentPanel && PublishWebviewPanel.currentPanel.projectPath === projectPath) {
            PublishWebviewPanel.currentPanel.panel.reveal(column);
            return PublishWebviewPanel.currentPanel;
        }

        const panel = vscode.window.createWebviewPanel(
            PublishWebviewPanel.viewType,
            `Publish Profiles: ${path.basename(projectPath)}`,
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [extensionUri]
            }
        );

        PublishWebviewPanel.currentPanel = new PublishWebviewPanel(panel, extensionUri, projectPath, publishManager, cli);
        return PublishWebviewPanel.currentPanel;
    }

    private constructor(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        projectPath: string,
        publishManager: PublishManager,
        cli: DotnetCli
    ) {
        this.panel = panel;
        this.extensionUri = extensionUri;
        this.projectPath = projectPath;
        this.publishManager = publishManager;
        this.cli = cli;

        this.updateWebview();

        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

        this.panel.webview.onDidReceiveMessage(
            async (message) => {
                switch (message.command) {
                    case 'refresh':
                        await this.updateWebview();
                        break;
                    case 'publish':
                        await this.publishManager.publishWithProfile(this.projectPath, message.profileName);
                        break;
                    case 'delete':
                        const confirm = await vscode.window.showWarningMessage(
                            `Delete publish profile '${message.profileName}'?`,
                            { modal: true },
                            'Delete',
                            'Cancel'
                        );
                        if (confirm === 'Delete') {
                            await this.publishManager.deleteProfile(message.profilePath);
                            await this.updateWebview();
                        }
                        break;
                    case 'create':
                        // Fallback to net8.0 if we don't parse the csproj
                        const tf = 'net8.0';
                        
                        await this.publishManager.createFolderProfile(
                            this.projectPath,
                            message.profileName,
                            tf,
                            message.configuration || 'Release',
                            message.runtimeIdentifier || 'win-x64',
                            message.publishDir || 'bin\\Release\\net8.0\\publish\\'
                        );
                        await this.updateWebview();
                        break;
                }
            },
            null,
            this.disposables
        );
    }

    public dispose() {
        PublishWebviewPanel.currentPanel = undefined;
        this.panel.dispose();
        while (this.disposables.length) {
            const x = this.disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }

    private async updateWebview() {
        const profiles = await this.publishManager.getProfiles(this.projectPath);
        this.panel.webview.html = this.getHtmlForWebview(profiles);
    }

    private getNonce(): string {
        let text = '';
        const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        for (let i = 0; i < 32; i++) {
            text += possible.charAt(Math.floor(Math.random() * possible.length));
        }
        return text;
    }

    private getHtmlForWebview(profiles: PublishProfile[]): string {
        const nonce = this.getNonce();

        const profileCards = profiles.map(p => `
            <div class="card">
                <h3>${p.name}</h3>
                <div class="card-details">
                    <div><strong>Framework:</strong> ${p.targetFramework || 'N/A'}</div>
                    <div><strong>Runtime:</strong> ${p.runtimeIdentifier || 'N/A'}</div>
                    <div><strong>Publish Dir:</strong> ${p.publishDir || 'N/A'}</div>
                    <div><strong>Protocol:</strong> ${p.publishProtocol || 'N/A'}</div>
                </div>
                <div class="button-group">
                    <button class="primary" onclick="publishProfile('${p.name}')">Publish</button>
                    <button class="danger" onclick="deleteProfile('${p.name}', '${p.path.replace(/\\/g, '\\\\')}')">Delete</button>
                </div>
            </div>
        `).join('');

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${this.panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
    <title>Publish Profiles</title>
    <style>
        body {
            font-family: var(--vscode-font-family, 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif);
            padding: 20px;
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
        }
        .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 20px;
        }
        .card-container {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        .card {
            background-color: var(--vscode-editorWidget-background);
            border: 1px solid var(--vscode-widget-border);
            border-radius: 6px;
            padding: 15px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
        }
        .card h3 {
            margin-top: 0;
            border-bottom: 1px solid var(--vscode-widget-border);
            padding-bottom: 8px;
            color: var(--vscode-editor-foreground);
        }
        .card-details {
            margin-bottom: 15px;
            font-size: 0.9em;
            color: var(--vscode-descriptionForeground);
            line-height: 1.5;
        }
        .button-group {
            display: flex;
            gap: 10px;
        }
        button {
            padding: 6px 12px;
            cursor: pointer;
            border: none;
            border-radius: 4px;
            font-weight: bold;
        }
        button.primary {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }
        button.primary:hover { background-color: var(--vscode-button-hoverBackground); }
        
        button.secondary {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }
        button.secondary:hover { background-color: var(--vscode-button-secondaryHoverBackground); }
        
        button.danger {
            background-color: #d32f2f;
            color: white;
        }
        button.danger:hover { background-color: #b71c1c; }

        .create-form {
            background-color: var(--vscode-editorWidget-background);
            border: 1px solid var(--vscode-widget-border);
            padding: 15px;
            border-radius: 6px;
            margin-top: 20px;
        }
        .form-group { margin-bottom: 10px; }
        .form-group label { display: block; margin-bottom: 4px; font-weight: bold; }
        .form-group input {
            width: 100%;
            padding: 6px;
            box-sizing: border-box;
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
        }
    </style>
</head>
<body>
    <div class="header">
        <h2>Publish Profiles</h2>
        <button class="secondary" onclick="refresh()">Refresh</button>
    </div>

    ${profiles.length === 0 ? '<p>No publish profiles found. Create one below.</p>' : ''}

    <div class="card-container">
        ${profileCards}
    </div>

    <div class="create-form">
        <h3>Create New Folder Publish Profile</h3>
        <div class="form-group">
            <label>Profile Name</label>
            <input type="text" id="newName" placeholder="e.g. FolderProfile">
        </div>
        <div class="form-group">
            <label>Target Runtime (RID)</label>
            <input type="text" id="newRid" placeholder="e.g. win-x64, linux-x64" value="win-x64">
        </div>
        <div class="form-group">
            <label>Publish Directory</label>
            <input type="text" id="newDir" placeholder="e.g. bin\\Release\\net8.0\\publish\\" value="bin\\Release\\net8.0\\publish\\">
        </div>
        <button class="primary" onclick="createProfile()">Create Profile</button>
    </div>

    <script nonce="${nonce}">
        const vscode = acquireVsCodeApi();

        function refresh() {
            vscode.postMessage({ command: 'refresh' });
        }

        function publishProfile(name) {
            vscode.postMessage({ command: 'publish', profileName: name });
        }

        function deleteProfile(name, path) {
            vscode.postMessage({ command: 'delete', profileName: name, profilePath: path });
        }

        function createProfile() {
            const name = document.getElementById('newName').value;
            const rid = document.getElementById('newRid').value;
            const dir = document.getElementById('newDir').value;

            if (!name) return;

            vscode.postMessage({
                command: 'create',
                profileName: name,
                runtimeIdentifier: rid,
                publishDir: dir,
                configuration: 'Release'
            });
        }
    </script>
</body>
</html>`;
    }
}
