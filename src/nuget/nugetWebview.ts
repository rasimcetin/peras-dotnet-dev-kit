import * as vscode from 'vscode';
import * as path from 'path';
import { NuGetManager, InstalledPackage, PackageUpdateInfo, PackageConsolidationInfo } from './nugetManager';
import { CachedPackageInfo, PackageMetadata } from './nugetCacheReader';

export class NuGetWebviewPanel {
    public static currentPanel: NuGetWebviewPanel | undefined;
    private static readonly viewType = 'perasNuGetManager';

    private readonly panel: vscode.WebviewPanel;
    private readonly extensionUri: vscode.Uri;
    private readonly projectPath: string;
    private readonly nugetManager: NuGetManager;
    private disposables: vscode.Disposable[] = [];

    public static createOrShow(
        extensionUri: vscode.Uri,
        projectPath: string,
        nugetManager: NuGetManager
    ): NuGetWebviewPanel {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

        if (NuGetWebviewPanel.currentPanel && NuGetWebviewPanel.currentPanel.projectPath === projectPath) {
            NuGetWebviewPanel.currentPanel.panel.reveal(column);
            return NuGetWebviewPanel.currentPanel;
        }

        const panel = vscode.window.createWebviewPanel(
            NuGetWebviewPanel.viewType,
            `NuGet: ${path.basename(projectPath)}`,
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [extensionUri]
            }
        );

        NuGetWebviewPanel.currentPanel = new NuGetWebviewPanel(panel, extensionUri, projectPath, nugetManager);
        return NuGetWebviewPanel.currentPanel;
    }

    private constructor(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        projectPath: string,
        nugetManager: NuGetManager
    ) {
        this.panel = panel;
        this.extensionUri = extensionUri;
        this.projectPath = projectPath;
        this.nugetManager = nugetManager;

        // Set the webview's initial html content
        this.updateWebview();

        // Listen for when the panel is disposed
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

        // Handle messages from the webview
        this.panel.webview.onDidReceiveMessage(
            async (message) => {
                switch (message.command) {
                    case 'search':
                        const searchResults = await this.nugetManager.searchPackages(message.query);
                        this.panel.webview.postMessage({ command: 'searchResult', results: searchResults });
                        break;
                    case 'getInstalled':
                        const installed = await this.nugetManager.getInstalledPackages(this.projectPath);
                        this.panel.webview.postMessage({ command: 'installedResult', packages: installed });
                        break;
                    case 'getUpdates':
                        const updates = await this.nugetManager.checkForUpdates(this.projectPath);
                        this.panel.webview.postMessage({ command: 'updatesResult', updates: updates });
                        break;
                    case 'getDetails':
                        const details = await this.nugetManager.getPackageDetails(message.packageId, message.version);
                        this.panel.webview.postMessage({ command: 'detailsResult', details: details });
                        break;
                    case 'install':
                        try {
                            await vscode.window.withProgress({
                                location: vscode.ProgressLocation.Notification,
                                title: `Installing NuGet Package ${message.packageId}...`,
                                cancellable: false
                            }, async () => {
                                await this.nugetManager.addPackage(this.projectPath, message.packageId, message.version);
                            });
                            // Refresh
                            const freshInstalled = await this.nugetManager.getInstalledPackages(this.projectPath);
                            this.panel.webview.postMessage({ command: 'installedResult', packages: freshInstalled, refresh: true });
                            vscode.commands.executeCommand('peras.solutionExplorer.refresh');
                        } catch (err: any) {
                            vscode.window.showErrorMessage(`Failed to install package: ${err.message || err}`);
                        }
                        break;
                    case 'uninstall':
                        try {
                            await vscode.window.withProgress({
                                location: vscode.ProgressLocation.Notification,
                                title: `Removing NuGet Package ${message.packageId}...`,
                                cancellable: false
                            }, async () => {
                                await this.nugetManager.removePackage(this.projectPath, message.packageId);
                            });
                            // Refresh
                            const freshInstalled = await this.nugetManager.getInstalledPackages(this.projectPath);
                            this.panel.webview.postMessage({ command: 'installedResult', packages: freshInstalled, refresh: true });
                            vscode.commands.executeCommand('peras.solutionExplorer.refresh');
                        } catch (err: any) {
                            vscode.window.showErrorMessage(`Failed to remove package: ${err.message || err}`);
                        }
                        break;
                    case 'updatePackage':
                        try {
                            await vscode.window.withProgress({
                                location: vscode.ProgressLocation.Notification,
                                title: `Updating NuGet Package ${message.packageId}...`,
                                cancellable: false
                            }, async () => {
                                await this.nugetManager.updatePackage(this.projectPath, message.packageId, message.version);
                            });
                            // Refresh
                            const freshUpdates = await this.nugetManager.checkForUpdates(this.projectPath);
                            this.panel.webview.postMessage({ command: 'updatesResult', updates: freshUpdates, refresh: true });
                            vscode.commands.executeCommand('peras.solutionExplorer.refresh');
                        } catch (err: any) {
                            vscode.window.showErrorMessage(`Failed to update package: ${err.message || err}`);
                        }
                        break;
                    case 'getConsolidate':
                        const consolidateData = await this.nugetManager.getSolutionPackages();
                        this.panel.webview.postMessage({ command: 'consolidateResult', data: consolidateData });
                        break;
                    case 'consolidate':
                        try {
                            await vscode.window.withProgress({
                                location: vscode.ProgressLocation.Notification,
                                title: `Consolidating NuGet Package ${message.packageId}...`,
                                cancellable: false
                            }, async () => {
                                await this.nugetManager.consolidatePackage(message.packageId, message.version);
                            });
                            // Refresh
                            const freshConsolidate = await this.nugetManager.getSolutionPackages();
                            this.panel.webview.postMessage({ command: 'consolidateResult', data: freshConsolidate, refresh: true });
                            vscode.commands.executeCommand('peras.solutionExplorer.refresh');
                        } catch (err: any) {
                            vscode.window.showErrorMessage(`Failed to consolidate package: ${err.message || err}`);
                        }
                        break;
                }
            },
            null,
            this.disposables
        );
    }

    public dispose() {
        NuGetWebviewPanel.currentPanel = undefined;

        this.panel.dispose();

        while (this.disposables.length) {
            const x = this.disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }

    private updateWebview() {
        this.panel.title = `NuGet: ${path.basename(this.projectPath)}`;
        this.panel.webview.html = this.getHtmlForWebview();
    }

    private getNonce(): string {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        let nonce = '';
        for (let i = 0; i < 32; i++) {
            nonce += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return nonce;
    }

    private getHtmlForWebview(): string {
        const nonce = this.getNonce();
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy"
          content="default-src 'none'; style-src ${this.panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
    <title>NuGet Package Manager</title>
    <style>
        body {
            font-family: var(--vscode-font-family, 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif);
            font-size: var(--vscode-font-size, 13px);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            margin: 0;
            padding: 0;
            display: flex;
            flex-direction: column;
            height: 100vh;
            overflow: hidden;
        }

        /* Tabs Container */
        .tabs-header {
            display: flex;
            border-bottom: 1px solid var(--vscode-panel-border);
            background-color: var(--vscode-sideBar-background);
            padding: 0 16px;
        }

        .tab {
            padding: 10px 16px;
            cursor: pointer;
            border-bottom: 2px solid transparent;
            color: var(--vscode-tab-inactiveForeground);
            font-weight: 600;
            transition: all 0.2s ease;
        }

        .tab:hover {
            color: var(--vscode-tab-activeForeground);
        }

        .tab.active {
            color: var(--vscode-tab-activeForeground);
            border-bottom: 2px solid var(--vscode-activityBarBadge-background);
        }

        /* Layout Grid */
        .workspace {
            display: flex;
            flex: 1;
            overflow: hidden;
        }

        .main-pane {
            flex: 2;
            display: flex;
            flex-direction: column;
            padding: 16px;
            overflow-y: auto;
            border-right: 1px solid var(--vscode-panel-border);
        }

        .details-pane {
            flex: 1;
            padding: 16px;
            overflow-y: auto;
            background-color: var(--vscode-sideBar-background);
            display: flex;
            flex-direction: column;
            gap: 16px;
        }

        /* Controls */
        .search-container {
            display: flex;
            gap: 8px;
            margin-bottom: 16px;
        }

        input[type="text"] {
            flex: 1;
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 6px 10px;
            border-radius: 4px;
            outline: none;
        }

        input[type="text"]:focus {
            border-color: var(--vscode-focusBorder);
        }

        button {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 6px 16px;
            border-radius: 4px;
            cursor: pointer;
            font-weight: 600;
            transition: background-color 0.2s ease;
        }

        button:hover {
            background-color: var(--vscode-button-hoverBackground);
        }

        button.secondary {
            background-color: var(--vscode-button-secondaryBackground, #5f6368);
            color: var(--vscode-button-secondaryForeground, #ffffff);
        }
        
        button.secondary:hover {
            background-color: var(--vscode-button-secondaryHoverBackground, #70757a);
        }

        /* Package Cards list */
        .package-list {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }

        .package-card {
            border: 1px solid var(--vscode-panel-border);
            border-radius: 6px;
            padding: 12px;
            background-color: var(--vscode-sideBar-background);
            cursor: pointer;
            transition: transform 0.15s ease, border-color 0.15s ease;
        }

        .package-card:hover {
            border-color: var(--vscode-focusBorder);
            transform: translateY(-1px);
        }

        .package-card.selected {
            border-color: var(--vscode-activityBarBadge-background);
            background-color: var(--vscode-list-inactiveSelectionBackground);
        }

        .package-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 4px;
        }

        .package-id {
            font-size: 1.1em;
            font-weight: bold;
            color: var(--vscode-textLink-foreground);
        }

        .package-version {
            font-size: 0.9em;
            color: var(--vscode-descriptionForeground);
            background-color: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            padding: 2px 6px;
            border-radius: 4px;
        }

        .package-desc {
            color: var(--vscode-descriptionForeground);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        /* Detail Elements */
        .details-title {
            font-size: 1.4em;
            font-weight: bold;
            margin-bottom: 4px;
        }

        .detail-version-selector {
            display: flex;
            align-items: center;
            gap: 8px;
            margin: 12px 0;
        }

        select {
            background-color: var(--vscode-dropdown-background);
            color: var(--vscode-dropdown-foreground);
            border: 1px solid var(--vscode-dropdown-border);
            padding: 6px;
            border-radius: 4px;
            outline: none;
            flex: 1;
        }

        .detail-meta-group {
            display: flex;
            flex-direction: column;
            gap: 6px;
            margin-top: 12px;
            border-top: 1px solid var(--vscode-panel-border);
            padding-top: 12px;
        }

        .detail-meta-item {
            display: flex;
            justify-content: space-between;
        }

        .detail-meta-label {
            font-weight: bold;
            color: var(--vscode-descriptionForeground);
        }

        .empty-state {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 200px;
            color: var(--vscode-descriptionForeground);
        }

        .spinner {
            border: 3px solid rgba(255, 255, 255, 0.1);
            width: 36px;
            height: 36px;
            border-radius: 50%;
            border-left-color: var(--vscode-activityBarBadge-background);
            animation: spin 1s linear infinite;
            margin: 20px auto;
        }

        @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
        }
    </style>
</head>
<body>
    <div class="tabs-header">
        <div class="tab active" id="tab-browse" data-tab="browse">Browse Offline</div>
        <div class="tab" id="tab-installed" data-tab="installed">Installed</div>
        <div class="tab" id="tab-updates" data-tab="updates">Updates</div>
        <div class="tab" id="tab-consolidate" data-tab="consolidate">Consolidate</div>
    </div>

    <div class="workspace">
        <div class="main-pane">
            <div id="browse-controls" class="search-container">
                <input type="text" id="search-input" placeholder="Search offline NuGet packages in cache...">
                <button id="search-btn">Search</button>
            </div>

            <div id="package-list" class="package-list">
                <!-- Dynamic List of packages -->
                <div class="empty-state">Loading packages...</div>
            </div>
        </div>

        <div class="details-pane" id="details-panel">
            <div class="empty-state">Select a package to view details</div>
        </div>
    </div>

    <script nonce="${nonce}">
        const vscode = acquireVsCodeApi();
        let currentTab = 'browse';
        let packagesData = [];
        let installedData = [];
        let updatesData = [];
        let consolidateData = [];
        let selectedPackage = null;
        let selectedVersionMeta = null;

        // Initial setup
        window.addEventListener('message', event => {
            const message = event.data;
            switch (message.command) {
                case 'searchResult':
                    packagesData = message.results;
                    renderPackageList();
                    break;
                case 'installedResult':
                    installedData = message.packages;
                    if (currentTab === 'installed') {
                        renderPackageList();
                    }
                    break;
                case 'updatesResult':
                    updatesData = message.updates;
                    if (currentTab === 'updates') {
                        renderPackageList();
                    }
                    break;
                case 'consolidateResult':
                    consolidateData = message.data;
                    if (currentTab === 'consolidate') {
                        renderPackageList();
                    }
                    break;
                case 'detailsResult':
                    selectedVersionMeta = message.details;
                    renderDetailsPanel();
                    break;
            }
        });

        // Load initial lists
        performSearch('');
        vscode.postMessage({ command: 'getInstalled' });
        vscode.postMessage({ command: 'getUpdates' });
        vscode.postMessage({ command: 'getConsolidate' });

        function switchTab(tabId) {
            currentTab = tabId;
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.getElementById('tab-' + tabId).classList.add('active');

            const browseControls = document.getElementById('browse-controls');
            if (tabId === 'browse') {
                browseControls.style.display = 'flex';
                renderPackageList();
            } else {
                browseControls.style.display = 'none';
                if (tabId === 'installed') {
                    vscode.postMessage({ command: 'getInstalled' });
                    renderPackageList();
                } else if (tabId === 'updates') {
                    vscode.postMessage({ command: 'getUpdates' });
                    renderPackageList();
                } else if (tabId === 'consolidate') {
                    vscode.postMessage({ command: 'getConsolidate' });
                    renderPackageList();
                }
            }
        }

        function performSearch() {
            const query = document.getElementById('search-input').value;
            document.getElementById('package-list').innerHTML = '<div class="spinner"></div>';
            vscode.postMessage({ command: 'search', query: query });
        }

        function renderPackageList() {
            const listContainer = document.getElementById('package-list');
            listContainer.innerHTML = '';
            
            let data = [];
            if (currentTab === 'browse') data = packagesData;
            else if (currentTab === 'installed') data = installedData;
            else if (currentTab === 'updates') data = updatesData;
            else if (currentTab === 'consolidate') data = consolidateData;

            if (!data || data.length === 0) {
                listContainer.innerHTML = '<div class="empty-state">No packages found</div>';
                return;
            }

            data.forEach((pkg, index) => {
                const card = document.createElement('div');
                card.className = 'package-card';
                if (selectedPackage && (selectedPackage.id === pkg.id || selectedPackage.name === pkg.name)) {
                    card.className += ' selected';
                }

                let id = pkg.id || pkg.name;
                let versionText = '';

                if (currentTab === 'browse') {
                    versionText = 'v' + pkg.latestVersion;
                } else if (currentTab === 'installed') {
                    versionText = 'v' + pkg.resolvedVersion;
                } else if (currentTab === 'updates') {
                    versionText = 'Installed: ' + pkg.currentVersion + ' ➔ Cached: ' + pkg.latestCachedVersion;
                } else if (currentTab === 'consolidate') {
                    const uniqueVersions = new Set(pkg.projects.map(p => p.version));
                    const hasMismatch = uniqueVersions.size > 1;
                    if (hasMismatch) {
                        versionText = \`<span style="background:var(--vscode-testing-iconFailed);color:white;padding:2px 6px;border-radius:4px;">Mismatch (\${uniqueVersions.size})</span>\`;
                    } else {
                        versionText = \`<span style="background:var(--vscode-testing-iconPassed);color:white;padding:2px 6px;border-radius:4px;">Synced (\${Array.from(uniqueVersions)[0]})</span>\`;
                    }
                }

                card.innerHTML = \`
                    <div class="package-header">
                        <span class="package-id">\${id}</span>
                        <span class="package-version">\${versionText}</span>
                    </div>
                    <div class="package-desc">\${pkg.description || 'NuGet package'}</div>
                \`;

                card.onclick = () => selectPackageItem(pkg);
                listContainer.appendChild(card);
            });
        }

        function selectPackageItem(pkg) {
            selectedPackage = pkg;
            renderPackageList();
            
            const detailsPanel = document.getElementById('details-panel');
            detailsPanel.innerHTML = '<div class="spinner"></div>';
            
            const packageId = pkg.id || pkg.name;

            if (currentTab === 'consolidate') {
                selectedVersionMeta = pkg;
                renderDetailsPanel();
            } else {
                const version = pkg.latestVersion || pkg.resolvedVersion || pkg.latestCachedVersion || pkg.currentVersion;
                vscode.postMessage({
                    command: 'getDetails',
                    packageId: packageId,
                    version: version
                });
            }
        }

        function renderDetailsPanel() {
            const detailsPanel = document.getElementById('details-panel');
            if (!selectedVersionMeta) {
                detailsPanel.innerHTML = '<div class="empty-state">Failed to load package details</div>';
                return;
            }

            const isInstalled = installedData.some(p => p.name === selectedVersionMeta.id || p.name === selectedVersionMeta.name);

            if (currentTab === 'consolidate') {
                const pkgInfo = selectedVersionMeta;
                const uniqueVersions = Array.from(new Set(pkgInfo.projects.map(p => p.version)));
                
                let actionBtnHtml = \`
                    <div style="display:flex;gap:8px;margin-bottom:12px;align-items:center;">
                        <label>Target Version:</label>
                        <select id="consolidate-version-select">
                            \${uniqueVersions.map(v => \`<option value="\${v}">\${v}</option>\`).join('')}
                        </select>
                        <button id="btn-action-nuget" data-action="consolidate" data-id="\${pkgInfo.name}">Consolidate</button>
                    </div>
                \`;
                
                let depHtml = pkgInfo.projects.map(p => 
                    \`<div style="margin-bottom: 4px;"><strong>\${p.projectName}</strong>: <span style="background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);padding:2px 4px;border-radius:3px;font-size:0.9em;">v\${p.version}</span></div>\`
                ).join('');
                
                detailsPanel.innerHTML = \`
                    <div class="details-title">\${pkgInfo.name}</div>
                    <div style="margin: 12px 0;">
                        \${actionBtnHtml}
                    </div>
                    <div class="detail-meta-group">
                        <div style="margin-top: 8px;">
                            <strong>Projects:</strong>
                            <div style="margin-top: 8px; padding-left: 8px;">
                                \${depHtml}
                            </div>
                        </div>
                    </div>
                \`;
            } else {
                let actionBtnHtml = '';
                if (currentTab === 'browse' || currentTab === 'installed') {
                    if (isInstalled) {
                        actionBtnHtml = \`<button id="btn-action-nuget" class="secondary" data-action="uninstall" data-id="\${selectedVersionMeta.id}">Uninstall</button>\`;
                    } else {
                        actionBtnHtml = \`<button id="btn-action-nuget" data-action="install" data-id="\${selectedVersionMeta.id}">Install</button>\`;
                    }
                } else if (currentTab === 'updates') {
                    const updateInfo = updatesData.find(u => u.name === selectedVersionMeta.id);
                    if (updateInfo) {
                        actionBtnHtml = \`<button id="btn-action-nuget" data-action="update" data-id="\${selectedVersionMeta.id}" data-version="\${updateInfo.latestCachedVersion}">Update to v\${updateInfo.latestCachedVersion}</button>\`;
                    }
                }

                // Version Dropdown
                let versionDropdownHtml = '';
                if (selectedPackage && selectedPackage.versions && selectedPackage.versions.length > 0) {
                    versionDropdownHtml = \`
                        <div class="detail-version-selector">
                            <label for="version-select">Version:</label>
                            <select id="version-select">
                                \${selectedPackage.versions.map(v => \`<option value="\${v}" \${v === selectedVersionMeta.version ? 'selected' : ''}>\${v}</option>\`).join('')}
                            </select>
                        </div>
                    \`;
                } else {
                    versionDropdownHtml = \`<div><strong>Version:</strong> \${selectedVersionMeta.version}</div>\`;
                }

                // Dependencies List
                let depHtml = 'None';
                if (selectedVersionMeta.dependencies && selectedVersionMeta.dependencies.length > 0) {
                    depHtml = selectedVersionMeta.dependencies.map(d => 
                        \`<div>\${d.id} (\${d.version}) [\${d.targetFramework || 'Any'}]</div>\`
                    ).join('');
                }

                detailsPanel.innerHTML = \`
                    <div class="details-title">\${selectedVersionMeta.id}</div>
                    <div style="color: var(--vscode-descriptionForeground)">by \${selectedVersionMeta.authors || 'Unknown'}</div>
                    
                    \${versionDropdownHtml}
                    
                    <div style="margin: 12px 0;">
                        \${actionBtnHtml}
                    </div>

                    <div style="line-height: 1.4; border-top: 1px solid var(--vscode-panel-border); padding-top: 12px;">
                        <strong>Description:</strong><br/>
                        \${selectedVersionMeta.description || 'No description available.'}
                    </div>

                    <div class="detail-meta-group">
                        <div class="detail-meta-item">
                            <span class="detail-meta-label">Tags:</span>
                            <span>\${selectedVersionMeta.tags || 'none'}</span>
                        </div>
                        <div style="margin-top: 8px;">
                            <strong>Dependencies:</strong>
                            <div style="margin-top: 4px; padding-left: 8px; font-family: monospace; font-size: 0.9em; max-height: 120px; overflow-y: auto;">
                                \${depHtml}
                            </div>
                        </div>
                    </div>
                \`;
            }

            // Wire up details panel handlers programmatically
            const actionBtn = document.getElementById('btn-action-nuget');
            if (actionBtn) {
                actionBtn.addEventListener('click', function() {
                    const action = actionBtn.getAttribute('data-action');
                    const packageId = actionBtn.getAttribute('data-id');
                    if (action === 'uninstall') {
                        uninstallPackage(packageId);
                    } else if (action === 'install') {
                        installPackage(packageId);
                    } else if (action === 'update') {
                        const version = actionBtn.getAttribute('data-version');
                        updatePackage(packageId, version);
                    } else if (action === 'consolidate') {
                        const selectEl = document.getElementById('consolidate-version-select');
                        vscode.postMessage({ command: 'consolidate', packageId: packageId, version: selectEl.value });
                    }
                });
            }

            const versionSelect = document.getElementById('version-select');
            if (versionSelect) {
                versionSelect.addEventListener('change', function(e) {
                    onVersionChange(e.target.value);
                });
            }
        }

        function onVersionChange(version) {
            vscode.postMessage({
                command: 'getDetails',
                packageId: selectedVersionMeta.id,
                version: version
            });
        }

        function installPackage(id) {
            const selectEl = document.getElementById('version-select');
            const version = selectEl ? selectEl.value : selectedVersionMeta.version;
            vscode.postMessage({ command: 'install', packageId: id, version: version });
        }

        function uninstallPackage(id) {
            vscode.postMessage({ command: 'uninstall', packageId: id });
        }

        function updatePackage(id, version) {
            vscode.postMessage({ command: 'updatePackage', packageId: id, version: version });
        }

        // Wire up tab clicks programmatically
        document.querySelectorAll('.tab').forEach(tab => {
            tab.addEventListener('click', () => {
                switchTab(tab.getAttribute('data-tab'));
            });
        });

        // Wire up search controls programmatically
        const searchInput = document.getElementById('search-input');
        if (searchInput) {
            searchInput.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    performSearch();
                }
            });
        }
        const searchBtn = document.getElementById('search-btn');
        if (searchBtn) {
            searchBtn.addEventListener('click', () => {
                performSearch();
            });
        }
    </script>
</body>
</html>`;
    }
}
