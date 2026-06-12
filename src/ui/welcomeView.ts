/**
 * @module welcomeView
 * @description Provides the "Get Started" webview shown in the Peras .NET
 * activity-bar panel when no solution is loaded.
 *
 * The view is theme-aware (uses `--vscode-*` CSS custom properties),
 * communicates back to the extension host via `postMessage`, and persists
 * a list of recently opened projects in global state.
 */

import * as vscode from 'vscode';
import { DotnetCli } from '../projectManager/dotnetCli';

/** Maximum number of recent projects shown in the welcome view. */
const MAX_RECENT_PROJECTS = 5;

/** Key used to persist recent projects in VS Code global state. */
const RECENT_PROJECTS_KEY = 'peras.recentProjects';

/** A recently-opened project entry. */
export interface RecentProject {
    /** Display name (project or solution file basename). */
    name: string;
    /** Absolute filesystem path. */
    path: string;
}

/**
 * Implements a {@link vscode.WebviewViewProvider} for the `perasWelcome`
 * webview in the activity-bar sidebar.
 *
 * The HTML content is generated entirely at runtime; no external HTML
 * files are needed.
 *
 * @example
 * ```ts
 * const provider = new WelcomeViewProvider(extensionUri, globalState, cli);
 * context.subscriptions.push(
 *   vscode.window.registerWebviewViewProvider('perasWelcome', provider),
 * );
 * ```
 */
export class WelcomeViewProvider implements vscode.WebviewViewProvider {
    /** View type ID — must match the one declared in `package.json`. */
    public static readonly viewType = 'perasWelcome';

    private readonly extensionUri: vscode.Uri;
    private readonly globalState: vscode.Memento;
    private readonly cli: DotnetCli;

    private view?: vscode.WebviewView;

    /**
     * @param extensionUri - The extension's root URI (used for CSP nonce generation).
     * @param globalState  - VS Code global state for persisting recent projects.
     * @param cli          - Shared {@link DotnetCli} instance.
     */
    constructor(
        extensionUri: vscode.Uri,
        globalState: vscode.Memento,
        cli: DotnetCli,
    ) {
        this.extensionUri = extensionUri;
        this.globalState = globalState;
        this.cli = cli;
    }

    // ──────────────────────────────────────────────
    //  WebviewViewProvider
    // ──────────────────────────────────────────────

    /**
     * Called by VS Code when the webview becomes visible.
     */
    public async resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ): Promise<void> {
        try {
            this.view = webviewView;

            webviewView.webview.options = {
                enableScripts: true,
                localResourceRoots: [this.extensionUri],
            };

            const recentProjects = this.getRecentProjects();

            // Render immediately with a default/loading state for SDK status
            webviewView.webview.html = this.getHtml(
                webviewView.webview,
                true, // Default to true or checking status
                undefined,
                recentProjects,
            );

            // Detect SDK presence asynchronously to prevent blocking the initial rendering.
            this.safeSdkCheck()
                .then(async (sdkInstalled) => {
                    const sdkVersion = sdkInstalled ? await this.safeSdkVersion() : undefined;
                    if (this.view) {
                        this.view.webview.html = this.getHtml(
                            this.view.webview,
                            sdkInstalled,
                            sdkVersion,
                            recentProjects,
                        );
                    }
                })
                .catch((err) => {
                    console.error('[Peras WelcomeView] Error during async SDK check:', err);
                });

            // Handle messages coming from the webview.
            webviewView.webview.onDidReceiveMessage(
                (message: { command: string; path?: string }) => {
                    this.handleMessage(message);
                },
            );
        } catch (err: any) {
            console.error('[Peras WelcomeView] Error in resolveWebviewView:', err);
            vscode.window.showErrorMessage(`Failed to initialize Get Started view: ${err.message || err}`);
        }
    }

    // ──────────────────────────────────────────────
    //  Recent projects
    // ──────────────────────────────────────────────

    /**
     * Adds a project to the recent-projects list (deduplicated, capped).
     *
     * @param name - Display name.
     * @param projectPath - Absolute path.
     */
    public async addRecentProject(name: string, projectPath: string): Promise<void> {
        let recents = this.getRecentProjects();

        // Remove duplicates
        recents = recents.filter((r) => r.path !== projectPath);
        recents.unshift({ name, path: projectPath });

        // Cap the list
        if (recents.length > MAX_RECENT_PROJECTS) {
            recents = recents.slice(0, MAX_RECENT_PROJECTS);
        }

        await this.globalState.update(RECENT_PROJECTS_KEY, recents);
        this.refresh();
    }

    /**
     * Returns the persisted list of recently-opened projects.
     */
    public getRecentProjects(): RecentProject[] {
        return this.globalState.get<RecentProject[]>(RECENT_PROJECTS_KEY, []);
    }

    /**
     * Forces a full re-render of the webview.
     */
    public async refresh(): Promise<void> {
        if (!this.view) {
            return;
        }

        const sdkInstalled = await this.safeSdkCheck();
        const sdkVersion = sdkInstalled ? await this.safeSdkVersion() : undefined;
        const recentProjects = this.getRecentProjects();

        this.view.webview.html = this.getHtml(
            this.view.webview,
            sdkInstalled,
            sdkVersion,
            recentProjects,
        );
    }

    // ──────────────────────────────────────────────
    //  Message handler
    // ──────────────────────────────────────────────

    /**
     * Dispatches messages received from the webview JavaScript.
     */
    private handleMessage(message: { command: string; path?: string }): void {
        switch (message.command) {
            case 'newProject':
                vscode.commands.executeCommand('peras.newProject');
                break;
            case 'openSolution':
                vscode.commands.executeCommand('peras.openSolution');
                break;
            case 'openRecent':
                if (message.path) {
                    const uri = vscode.Uri.file(message.path);
                    vscode.commands.executeCommand('vscode.openFolder', uri);
                }
                break;
            case 'openDocs':
                vscode.env.openExternal(
                    vscode.Uri.parse('https://github.com/peras/peras-dotnet-dev-kit/wiki'),
                );
                break;
            case 'openGitHub':
                vscode.env.openExternal(
                    vscode.Uri.parse('https://github.com/peras/peras-dotnet-dev-kit'),
                );
                break;
            case 'refresh':
                this.refresh();
                break;
        }
    }

    // ──────────────────────────────────────────────
    //  SDK helpers
    // ──────────────────────────────────────────────

    private async safeSdkCheck(): Promise<boolean> {
        try {
            return await this.cli.isInstalled();
        } catch {
            return false;
        }
    }

    private async safeSdkVersion(): Promise<string | undefined> {
        try {
            return await this.cli.getVersion();
        } catch {
            return undefined;
        }
    }

    // ──────────────────────────────────────────────
    //  HTML generation
    // ──────────────────────────────────────────────

    /**
     * Generates a nonce for the Content-Security-Policy header so that
     * only our inline `<script>` can execute.
     */
    private getNonce(): string {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        let nonce = '';
        for (let i = 0; i < 32; i++) {
            nonce += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return nonce;
    }

    /**
     * Builds the complete HTML document for the welcome webview.
     */
    private getHtml(
        webview: vscode.Webview,
        sdkInstalled: boolean,
        sdkVersion: string | undefined,
        recentProjects: RecentProject[],
    ): string {
        const nonce = this.getNonce();

        const sdkStatusHtml = sdkInstalled
            ? `<div class="sdk-status sdk-ok">
                   <span class="codicon codicon-check"></span>
                   <span>.NET SDK ${this.escapeHtml(sdkVersion ?? '')} detected</span>
               </div>`
            : `<div class="sdk-status sdk-missing">
                   <span class="codicon codicon-warning"></span>
                   <span>.NET SDK not found — <a href="#" id="link-learn-more">learn more</a></span>
               </div>`;

        const recentHtml =
            recentProjects.length > 0
                ? `<div class="section">
                       <h3>Recent Projects</h3>
                       <ul class="recent-list">
                           ${recentProjects
                               .map(
                                   (r) =>
                                       `<li>
                                           <a href="#" class="recent-item" data-path="${this.escapeHtml(r.path)}" title="${this.escapeHtml(r.path)}">
                                               <span class="codicon codicon-folder"></span>
                                               <span>${this.escapeHtml(r.name)}</span>
                                           </a>
                                       </li>`,
                               )
                               .join('\n')}
                       </ul>
                   </div>`
                : '';

        return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy"
          content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
    <style>
        /* ── Reset & Base ── */
        *,
        *::before,
        *::after {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-sideBar-background);
            padding: 16px;
            line-height: 1.5;
        }

        /* ── Header ── */
        .header {
            text-align: center;
            margin-bottom: 20px;
            padding-bottom: 16px;
            border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, rgba(128,128,128,0.2)));
        }

        .header .logo {
            font-size: 28px;
            margin-bottom: 4px;
        }

        .header h1 {
            font-size: 16px;
            font-weight: 600;
            color: var(--vscode-foreground);
            margin-bottom: 2px;
        }

        .header .subtitle {
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
        }

        /* ── Sections ── */
        .section {
            margin-bottom: 20px;
        }

        .section h3 {
            font-size: 12px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--vscode-sideBarSectionHeader-foreground, var(--vscode-foreground));
            margin-bottom: 8px;
        }

        /* ── Buttons ── */
        .btn {
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            padding: 8px 12px;
            margin-bottom: 6px;
            border: none;
            border-radius: 4px;
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            cursor: pointer;
            transition: background-color 0.15s ease;
        }

        .btn-primary {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }

        .btn-primary:hover {
            background-color: var(--vscode-button-hoverBackground);
        }

        .btn-secondary {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }

        .btn-secondary:hover {
            background-color: var(--vscode-button-secondaryHoverBackground);
        }

        .btn:focus-visible {
            outline: 1px solid var(--vscode-focusBorder);
            outline-offset: 1px;
        }

        /* ── Recent list ── */
        .recent-list {
            list-style: none;
        }

        .recent-item {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 5px 8px;
            border-radius: 4px;
            color: var(--vscode-textLink-foreground);
            text-decoration: none;
            font-size: var(--vscode-font-size);
            transition: background-color 0.15s ease;
        }

        .recent-item:hover {
            background-color: var(--vscode-list-hoverBackground);
            color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground));
        }

        /* ── Quick links ── */
        .quick-links {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
        }

        .quick-link {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            font-size: 12px;
            color: var(--vscode-textLink-foreground);
            text-decoration: none;
            cursor: pointer;
        }

        .quick-link:hover {
            text-decoration: underline;
            color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground));
        }

        /* ── SDK status ── */
        .sdk-status {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 8px 10px;
            border-radius: 4px;
            font-size: 12px;
            margin-bottom: 16px;
        }

        .sdk-ok {
            background-color: var(--vscode-inputValidation-infoBackground, rgba(0, 122, 204, 0.1));
            border: 1px solid var(--vscode-inputValidation-infoBorder, rgba(0, 122, 204, 0.4));
            color: var(--vscode-foreground);
        }

        .sdk-missing {
            background-color: var(--vscode-inputValidation-warningBackground, rgba(205, 147, 0, 0.1));
            border: 1px solid var(--vscode-inputValidation-warningBorder, rgba(205, 147, 0, 0.4));
            color: var(--vscode-foreground);
        }

        .sdk-missing a {
            color: var(--vscode-textLink-foreground);
        }

        /* ── Divider ── */
        .divider {
            border: none;
            border-top: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, rgba(128,128,128,0.2)));
            margin: 16px 0;
        }

        /* ── Codicon approximation (webview doesn't load codicons by default) ── */
        .codicon::before {
            font-family: var(--vscode-font-family);
        }
    </style>
</head>
<body>
    <!-- Header -->
    <div class="header">
        <div class="logo">⬡</div>
        <h1>Peras .NET Dev Kit</h1>
        <div class="subtitle">Offline-first .NET development for VS Code</div>
    </div>

    <!-- SDK Status -->
    ${sdkStatusHtml}

    <!-- Get Started -->
    <div class="section">
        <h3>Get Started</h3>
        <button class="btn btn-primary" id="btn-new-project">
            ＋ Create New Project
        </button>
        <button class="btn btn-secondary" id="btn-open-solution">
            📂 Open Existing Solution
        </button>
    </div>

    <!-- Recent Projects -->
    ${recentHtml}

    <hr class="divider">

    <!-- Quick Links -->
    <div class="section">
        <h3>Quick Links</h3>
        <div class="quick-links">
            <a class="quick-link" href="#" id="link-docs">
                📖 Documentation
            </a>
            <a class="quick-link" href="#" id="link-github">
                🔗 GitHub
            </a>
        </div>
    </div>

    <script nonce="${nonce}">
        // Acquire the VS Code API exactly once.
        const vscode = acquireVsCodeApi();

        /**
         * Sends a command message to the extension host.
         * @param {string} command
         * @param {string} [path]
         */
        function postMsg(command, path) {
            vscode.postMessage({ command, path });
        }

        // Wire up buttons and links programmatically
        const btnNewProject = document.getElementById('btn-new-project');
        if (btnNewProject) {
            btnNewProject.addEventListener('click', function() {
                postMsg('newProject');
            });
        }

        const btnOpenSolution = document.getElementById('btn-open-solution');
        if (btnOpenSolution) {
            btnOpenSolution.addEventListener('click', function() {
                postMsg('openSolution');
            });
        }

        const linkLearnMore = document.getElementById('link-learn-more');
        if (linkLearnMore) {
            linkLearnMore.addEventListener('click', function(e) {
                e.preventDefault();
                postMsg('openDocs');
            });
        }

        const linkDocs = document.getElementById('link-docs');
        if (linkDocs) {
            linkDocs.addEventListener('click', function(e) {
                e.preventDefault();
                postMsg('openDocs');
            });
        }

        const linkGithub = document.getElementById('link-github');
        if (linkGithub) {
            linkGithub.addEventListener('click', function(e) {
                e.preventDefault();
                postMsg('openGitHub');
            });
        }

        // Wire up recent-project links.
        document.querySelectorAll('.recent-item').forEach(function(el) {
            el.addEventListener('click', function(e) {
                e.preventDefault();
                postMsg('openRecent', el.getAttribute('data-path'));
            });
        });
    </script>
</body>
</html>`;
    }

    /**
     * Escapes HTML special characters to prevent injection.
     */
    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }
}
