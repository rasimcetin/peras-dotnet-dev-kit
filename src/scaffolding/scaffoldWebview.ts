import * as vscode from 'vscode';
import * as path from 'path';
import { ScaffoldManager } from './scaffoldManager';

export class ScaffoldWebviewPanel {
    public static currentPanel: ScaffoldWebviewPanel | undefined;
    private static readonly viewType = 'perasScaffold';

    private readonly panel: vscode.WebviewPanel;
    private readonly extensionUri: vscode.Uri;
    private readonly projectPath: string;
    private readonly targetFolder: string;
    private readonly scaffoldManager: ScaffoldManager;
    private disposables: vscode.Disposable[] = [];

    public static createOrShow(
        extensionUri: vscode.Uri,
        projectPath: string,
        targetFolder: string,
        scaffoldManager: ScaffoldManager
    ): ScaffoldWebviewPanel {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

        if (ScaffoldWebviewPanel.currentPanel && ScaffoldWebviewPanel.currentPanel.projectPath === projectPath) {
            ScaffoldWebviewPanel.currentPanel.panel.reveal(column);
            return ScaffoldWebviewPanel.currentPanel;
        }

        const panel = vscode.window.createWebviewPanel(
            ScaffoldWebviewPanel.viewType,
            `Add Scaffolded Item`,
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [extensionUri]
            }
        );

        ScaffoldWebviewPanel.currentPanel = new ScaffoldWebviewPanel(panel, extensionUri, projectPath, targetFolder, scaffoldManager);
        return ScaffoldWebviewPanel.currentPanel;
    }

    private constructor(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        projectPath: string,
        targetFolder: string,
        scaffoldManager: ScaffoldManager
    ) {
        this.panel = panel;
        this.extensionUri = extensionUri;
        this.projectPath = projectPath;
        this.targetFolder = targetFolder;
        this.scaffoldManager = scaffoldManager;

        this.updateWebview();

        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

        this.panel.webview.onDidReceiveMessage(
            async (message) => {
                switch (message.command) {
                    case 'scaffold':
                        await this.scaffoldManager.runScaffold(
                            this.projectPath,
                            this.targetFolder,
                            message.generator,
                            message.name,
                            message.modelClass,
                            message.dbContext,
                            message.useAsync,
                            message.apiController
                        );
                        this.panel.dispose();
                        break;
                    case 'cancel':
                        this.panel.dispose();
                        break;
                }
            },
            null,
            this.disposables
        );
    }

    public dispose() {
        ScaffoldWebviewPanel.currentPanel = undefined;
        this.panel.dispose();
        while (this.disposables.length) {
            const x = this.disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }

    private updateWebview() {
        this.panel.webview.html = this.getHtmlForWebview();
    }

    private getNonce(): string {
        let text = '';
        const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        for (let i = 0; i < 32; i++) {
            text += possible.charAt(Math.floor(Math.random() * possible.length));
        }
        return text;
    }

    private getHtmlForWebview(): string {
        const nonce = this.getNonce();
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${this.panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
    <title>Add Scaffolded Item</title>
    <style>
        body {
            font-family: var(--vscode-font-family, 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif);
            padding: 20px;
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
        }
        .form-group { margin-bottom: 15px; }
        label { display: block; margin-bottom: 5px; font-weight: bold; }
        input[type="text"], select {
            width: 100%;
            padding: 8px;
            box-sizing: border-box;
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
        }
        .checkbox-group {
            display: flex;
            align-items: center;
            margin-bottom: 10px;
        }
        .checkbox-group input { margin-right: 8px; }
        .checkbox-group label { margin-bottom: 0; font-weight: normal; }
        .button-group {
            display: flex;
            gap: 10px;
            margin-top: 20px;
        }
        button {
            padding: 8px 16px;
            cursor: pointer;
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 4px;
            font-weight: bold;
        }
        button:hover {
            background-color: var(--vscode-button-hoverBackground);
        }
        button.secondary {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }
        button.secondary:hover {
            background-color: var(--vscode-button-secondaryHoverBackground);
        }
    </style>
</head>
<body>
    <h2>Add Scaffolded Item</h2>
    <div style="margin-bottom: 20px; color: var(--vscode-descriptionForeground);">
        Target Folder: ${this.targetFolder}
    </div>

    <div class="form-group">
        <label for="generator">Generator Type</label>
        <select id="generator">
            <option value="controller">MVC Controller / API Controller</option>
            <option value="razorpage">Razor Page</option>
            <option value="identity">Identity</option>
        </select>
    </div>

    <div class="form-group">
        <label for="name">Name (e.g. ProductsController, Index)</label>
        <input type="text" id="name" placeholder="Enter name...">
    </div>

    <div class="form-group" id="model-group">
        <label for="modelClass">Model Class Name (Optional, e.g. Product)</label>
        <input type="text" id="modelClass" placeholder="Model class for Entity Framework">
    </div>

    <div class="form-group" id="dbcontext-group">
        <label for="dbContext">DbContext Class Name (Optional, e.g. AppDbContext)</label>
        <input type="text" id="dbContext" placeholder="DbContext class">
    </div>

    <div class="checkbox-group" id="async-group">
        <input type="checkbox" id="useAsync" checked>
        <label for="useAsync">Use async controller actions</label>
    </div>

    <div class="checkbox-group" id="api-group">
        <input type="checkbox" id="apiController">
        <label for="apiController">Generate an API Controller (instead of MVC)</label>
    </div>

    <div class="button-group">
        <button id="scaffoldBtn">Add</button>
        <button id="cancelBtn" class="secondary">Cancel</button>
    </div>

    <script nonce="${nonce}">
        const vscode = acquireVsCodeApi();

        const generatorSelect = document.getElementById('generator');
        const apiGroup = document.getElementById('api-group');

        generatorSelect.addEventListener('change', () => {
            if (generatorSelect.value === 'controller') {
                apiGroup.style.display = 'flex';
            } else {
                apiGroup.style.display = 'none';
            }
        });

        document.getElementById('scaffoldBtn').addEventListener('click', () => {
            const generator = document.getElementById('generator').value;
            const name = document.getElementById('name').value;
            const modelClass = document.getElementById('modelClass').value;
            const dbContext = document.getElementById('dbContext').value;
            const useAsync = document.getElementById('useAsync').checked;
            const apiController = document.getElementById('apiController').checked;

            if (!name && generator !== 'identity') {
                return; // require name unless identity
            }

            vscode.postMessage({
                command: 'scaffold',
                generator: generator,
                name: name,
                modelClass: modelClass || undefined,
                dbContext: dbContext || undefined,
                useAsync: useAsync,
                apiController: apiController
            });
        });

        document.getElementById('cancelBtn').addEventListener('click', () => {
            vscode.postMessage({ command: 'cancel' });
        });
    </script>
</body>
</html>`;
    }
}
