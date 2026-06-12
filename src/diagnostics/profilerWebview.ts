import * as vscode from 'vscode';
import * as path from 'path';
import { ProfilerManager } from './profilerManager';

export class ProfilerWebviewPanel {
    public static currentPanel: ProfilerWebviewPanel | undefined;
    private static readonly viewType = 'perasProfiler';

    private readonly panel: vscode.WebviewPanel;
    private readonly extensionUri: vscode.Uri;
    private readonly projectPath: string;
    private readonly profilerManager: ProfilerManager;
    private disposables: vscode.Disposable[] = [];

    public static createOrShow(
        extensionUri: vscode.Uri,
        projectPath: string,
        profilerManager: ProfilerManager
    ): ProfilerWebviewPanel {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

        if (ProfilerWebviewPanel.currentPanel) {
            ProfilerWebviewPanel.currentPanel.panel.reveal(column);
            return ProfilerWebviewPanel.currentPanel;
        }

        const panel = vscode.window.createWebviewPanel(
            ProfilerWebviewPanel.viewType,
            `Diagnostics Profiler`,
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [extensionUri]
            }
        );

        ProfilerWebviewPanel.currentPanel = new ProfilerWebviewPanel(panel, extensionUri, projectPath, profilerManager);
        return ProfilerWebviewPanel.currentPanel;
    }

    private constructor(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        projectPath: string,
        profilerManager: ProfilerManager
    ) {
        this.panel = panel;
        this.extensionUri = extensionUri;
        this.projectPath = projectPath;
        this.profilerManager = profilerManager;

        this.updateWebview();

        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

        this.panel.webview.onDidReceiveMessage(
            async (message) => {
                switch (message.command) {
                    case 'refreshProcesses':
                        const processes = await this.profilerManager.listProcesses();
                        this.panel.webview.postMessage({ command: 'processesList', data: processes });
                        break;
                    case 'collect':
                        const jsonStr = await this.profilerManager.collectMetrics(
                            message.pid,
                            message.duration,
                            this.projectPath
                        );
                        if (jsonStr) {
                            try {
                                // Data can be line-delimited JSON or a JSON array depending on dotnet-counters version
                                // Let's try parsing it as an array if it's wrapped, else split by newline
                                let parsed = [];
                                if (jsonStr.trim().startsWith('[')) {
                                    parsed = JSON.parse(jsonStr);
                                } else {
                                    parsed = jsonStr.split('\\n').filter(l => l.trim().length > 0).map(l => JSON.parse(l));
                                }
                                this.panel.webview.postMessage({ command: 'metricsData', data: parsed });
                            } catch (err: any) {
                                vscode.window.showErrorMessage('Failed to parse metrics data.');
                            }
                        } else {
                            this.panel.webview.postMessage({ command: 'collectFailed' });
                        }
                        break;
                }
            },
            null,
            this.disposables
        );
    }

    public dispose() {
        ProfilerWebviewPanel.currentPanel = undefined;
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
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${this.panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' https://cdn.jsdelivr.net;">
    <title>Diagnostics Profiler</title>
    <!-- Use Chart.js from CDN for charting -->
    <script nonce="${nonce}" src="https://cdn.jsdelivr.net/npm/chart.js"></script>
    <style>
        body {
            font-family: var(--vscode-font-family, 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif);
            padding: 20px;
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
        }
        .header { margin-bottom: 20px; }
        .form-group { margin-bottom: 15px; }
        label { display: block; margin-bottom: 5px; font-weight: bold; }
        select, input[type="number"] {
            width: 100%;
            padding: 8px;
            box-sizing: border-box;
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 4px;
        }
        .button-group { margin-top: 15px; display: flex; gap: 10px; align-items: center; }
        button {
            padding: 8px 16px;
            cursor: pointer;
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 4px;
            font-weight: bold;
        }
        button:hover { background-color: var(--vscode-button-hoverBackground); }
        button:disabled { opacity: 0.5; cursor: not-allowed; }
        .secondary {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }
        .secondary:hover { background-color: var(--vscode-button-secondaryHoverBackground); }
        
        .charts-container {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
            margin-top: 30px;
        }
        .chart-box {
            background-color: var(--vscode-editorWidget-background);
            border: 1px solid var(--vscode-widget-border);
            padding: 10px;
            border-radius: 6px;
        }
        #loading { display: none; color: var(--vscode-descriptionForeground); margin-left: 10px; }
    </style>
</head>
<body>
    <div class="header">
        <h2>.NET Diagnostics Profiler</h2>
        <p>Monitor real-time counters of your .NET applications using <code>dotnet-counters</code>.</p>
    </div>

    <div class="form-group">
        <label>Select Process</label>
        <div style="display: flex; gap: 10px;">
            <select id="processSelect">
                <option value="">Loading processes...</option>
            </select>
            <button class="secondary" onclick="refreshProcesses()">Refresh</button>
        </div>
    </div>

    <div class="form-group">
        <label>Duration (Seconds)</label>
        <input type="number" id="duration" value="10" min="5" max="60">
    </div>

    <div class="button-group">
        <button id="collectBtn" onclick="collectMetrics()">Collect Metrics</button>
        <span id="loading">Collecting metrics... Please wait.</span>
    </div>

    <div class="charts-container" id="charts" style="display: none;">
        <div class="chart-box"><canvas id="cpuChart"></canvas></div>
        <div class="chart-box"><canvas id="memChart"></canvas></div>
        <div class="chart-box"><canvas id="gcChart"></canvas></div>
        <div class="chart-box"><canvas id="threadChart"></canvas></div>
    </div>

    <script nonce="${nonce}">
        const vscode = acquireVsCodeApi();
        let cpuChartInstance, memChartInstance, gcChartInstance, threadChartInstance;

        window.addEventListener('message', event => {
            const message = event.data;
            switch (message.command) {
                case 'processesList':
                    populateProcesses(message.data);
                    break;
                case 'metricsData':
                    document.getElementById('loading').style.display = 'none';
                    document.getElementById('collectBtn').disabled = false;
                    renderCharts(message.data);
                    break;
                case 'collectFailed':
                    document.getElementById('loading').style.display = 'none';
                    document.getElementById('collectBtn').disabled = false;
                    break;
            }
        });

        // Init
        refreshProcesses();

        function refreshProcesses() {
            document.getElementById('processSelect').innerHTML = '<option value="">Loading...</option>';
            vscode.postMessage({ command: 'refreshProcesses' });
        }

        function populateProcesses(processes) {
            const select = document.getElementById('processSelect');
            if (processes.length === 0) {
                select.innerHTML = '<option value="">No .NET processes found</option>';
                return;
            }
            select.innerHTML = '';
            processes.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.pid;
                opt.textContent = \`[\${p.pid}] \${p.name}\`;
                select.appendChild(opt);
            });
        }

        function collectMetrics() {
            const pid = document.getElementById('processSelect').value;
            const duration = document.getElementById('duration').value;
            if (!pid) return;

            document.getElementById('loading').style.display = 'inline';
            document.getElementById('collectBtn').disabled = true;
            vscode.postMessage({ command: 'collect', pid: parseInt(pid), duration: parseInt(duration) });
        }

        function renderCharts(data) {
            document.getElementById('charts').style.display = 'grid';
            
            // Note: data payload format differs across dotnet versions
            // Usually we have an array of events
            // We want to group by event name over time
            const cpuData = [];
            const memData = [];
            const gcData = [];
            const threadData = [];
            const labels = [];
            let startTime = null;

            // Extract relevant counters from event stream
            data.forEach(item => {
                // If using 'dotnet-counters collect', format is events
                // Let's assume the JSON format output has { "timestamp": "...", "payload": { "Name": "cpu-usage", "Mean": 12.3 } } or similar
                // Adjusting based on standard output
                let name = item.Name || (item.payload && item.payload.Name);
                let value = item.Mean || item.Value || (item.payload && item.payload.Mean) || (item.payload && item.payload.Value) || 0;
                let ts = item.Timestamp || item.timestamp;

                if (!name || ts === undefined) return;
                
                if (!startTime) startTime = new Date(ts);
                const timeDiffStr = ((new Date(ts) - startTime) / 1000).toFixed(1) + 's';

                if (name === 'cpu-usage' || name === '% Time in GC since last GC' || name.includes('cpu')) {
                    if (!labels.includes(timeDiffStr)) labels.push(timeDiffStr);
                    cpuData.push({ x: timeDiffStr, y: value });
                } else if (name === 'working-set' || name.includes('memory') || name.includes('working set')) {
                    if (!labels.includes(timeDiffStr)) labels.push(timeDiffStr);
                    // convert to MB
                    memData.push({ x: timeDiffStr, y: value / (1024 * 1024) });
                } else if (name === 'gc-heap-size' || name.includes('GC Heap Size')) {
                    if (!labels.includes(timeDiffStr)) labels.push(timeDiffStr);
                    gcData.push({ x: timeDiffStr, y: value / (1024 * 1024) });
                } else if (name === 'threadpool-thread-count' || name.includes('ThreadPool Thread Count')) {
                    if (!labels.includes(timeDiffStr)) labels.push(timeDiffStr);
                    threadData.push({ x: timeDiffStr, y: value });
                }
            });

            // Cleanup old charts
            if (cpuChartInstance) cpuChartInstance.destroy();
            if (memChartInstance) memChartInstance.destroy();
            if (gcChartInstance) gcChartInstance.destroy();
            if (threadChartInstance) threadChartInstance.destroy();

            // Config template
            const getChartConfig = (label, ds, color) => ({
                type: 'line',
                data: {
                    datasets: [{
                        label: label,
                        data: ds,
                        borderColor: color,
                        backgroundColor: color + '33',
                        fill: true,
                        tension: 0.3
                    }]
                },
                options: {
                    responsive: true,
                    scales: {
                        x: { type: 'category' },
                        y: { beginAtZero: true }
                    }
                }
            });

            cpuChartInstance = new Chart(document.getElementById('cpuChart'), getChartConfig('CPU Usage (%)', cpuData, '#ff6384'));
            memChartInstance = new Chart(document.getElementById('memChart'), getChartConfig('Working Set (MB)', memData, '#36a2eb'));
            gcChartInstance = new Chart(document.getElementById('gcChart'), getChartConfig('GC Heap Size (MB)', gcData, '#ffce56'));
            threadChartInstance = new Chart(document.getElementById('threadChart'), getChartConfig('ThreadPool Threads', threadData, '#4bc0c0'));
        }
    </script>
</body>
</html>`;
    }
}
