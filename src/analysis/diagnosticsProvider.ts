import * as vscode from 'vscode';
import * as path from 'path';

export class DiagnosticsProvider implements vscode.Disposable {
    private readonly diagnosticCollection: vscode.DiagnosticCollection;
    private readonly customDiagnostics: Map<string, vscode.Diagnostic[]> = new Map();

    constructor() {
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection('peras-dotnet');
    }

    /**
     * Parses the stdout/stderr output of a `dotnet build` run and extracts MSBuild errors/warnings.
     */
    public parseBuildOutput(output: string): void {
        this.diagnosticCollection.clear();
        this.customDiagnostics.clear();

        const lines = output.split(/\r?\n/);
        const fileDiagnosticsMap: Map<string, vscode.Diagnostic[]> = new Map();

        // Regex pattern: ^(.+)\((\d+),(\d+)\):\s+(error|warning)\s+(\w+):\s+(.+)$
        // Example: C:\src\Program.cs(12,5): error CS0219: The variable 'x' is assigned but its value is never used
        const msbuildRegex = /^([^(]+)\((\d+),(\d+)\):\s+(error|warning)\s+([^:]+):\s+(.+)$/;

        for (const line of lines) {
            const match = msbuildRegex.exec(line.trim());
            if (match) {
                const filePath = match[1].trim();
                const lineNum = parseInt(match[2], 10) - 1; // 1-based to 0-based
                const colNum = parseInt(match[3], 10) - 1;  // 1-based to 0-based
                const severityStr = match[4].toLowerCase();
                const code = match[5].trim();
                const message = match[6].trim();

                const severity = severityStr === 'error' 
                    ? vscode.DiagnosticSeverity.Error 
                    : vscode.DiagnosticSeverity.Warning;

                const range = new vscode.Range(lineNum, colNum, lineNum, colNum + 10);
                const diagnostic = new vscode.Diagnostic(range, message, severity);
                diagnostic.code = code;
                diagnostic.source = 'MSBuild';

                const uri = vscode.Uri.file(filePath).toString();
                if (!fileDiagnosticsMap.has(uri)) {
                    fileDiagnosticsMap.set(uri, []);
                }
                fileDiagnosticsMap.get(uri)!.push(diagnostic);
            }
        }

        // Apply parsed diagnostics to the collection
        for (const [uriStr, diagnostics] of fileDiagnosticsMap.entries()) {
            const uri = vscode.Uri.parse(uriStr);
            this.diagnosticCollection.set(uri, diagnostics);
        }
    }

    /**
     * Set custom diagnostics (e.g. from the offline source analyzer) for a specific file.
     */
    public addCustomDiagnostics(uri: vscode.Uri, diagnostics: vscode.Diagnostic[]): void {
        this.customDiagnostics.set(uri.toString(), diagnostics);
        this.updateDiagnosticsForUri(uri);
    }

    /**
     * Helper to refresh all diagnostics for a file (combines MSBuild build errors and analyzer warnings).
     */
    private updateDiagnosticsForUri(uri: vscode.Uri): void {
        const uriStr = uri.toString();
        const collectionDiagnostics = this.diagnosticCollection.get(uri) || [];
        const customDiagnostics = this.customDiagnostics.get(uriStr) || [];
        
        // Merge them, preventing duplicates if they have the same code and message
        const combined = [...collectionDiagnostics];
        customDiagnostics.forEach(cd => {
            const exists = combined.some(d => d.code === cd.code && d.message === cd.message && d.range.start.line === cd.range.start.line);
            if (!exists) {
                combined.push(cd);
            }
        });

        this.diagnosticCollection.set(uri, combined);
    }

    public clearDiagnostics(): void {
        this.diagnosticCollection.clear();
        this.customDiagnostics.clear();
    }

    public clearFileDiagnostics(uri: vscode.Uri): void {
        this.diagnosticCollection.delete(uri);
        this.customDiagnostics.delete(uri.toString());
    }

    public dispose(): void {
        this.diagnosticCollection.dispose();
    }
}
