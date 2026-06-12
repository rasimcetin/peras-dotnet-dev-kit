import * as vscode from 'vscode';

export class CSharpAnalyzer {
    /**
     * Runs static analysis on the given C# document.
     * Uses optimized regex rules for high performance and offline capability.
     */
    public analyze(document: vscode.TextDocument): vscode.Diagnostic[] {
        const diagnostics: vscode.Diagnostic[] = [];
        const text = document.getText();
        const lines = text.split(/\r?\n/);

        const usings: { line: number, text: string, ns: string, range: vscode.Range }[] = [];
        const declaredTypes: string[] = [];

        // First pass: scan for usings and namespaces/classes
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();

            // 1. Unused & Duplicate Usings scan
            const usingMatch = trimmed.match(/^using\s+([\w.]+);/);
            if (usingMatch) {
                const ns = usingMatch[1];
                const parts = ns.split('.');
                const lastPart = parts[parts.length - 1];
                usings.push({
                    line: i,
                    text: trimmed,
                    ns: lastPart,
                    range: new vscode.Range(i, line.indexOf(ns), i, line.indexOf(ns) + ns.length)
                });
            }

            // Type declaration scanner
            const typeMatch = trimmed.match(/\b(class|interface|struct|enum|record)\s+(\w+)\b/);
            if (typeMatch) {
                declaredTypes.push(typeMatch[2]);
            }
        }

        // Second pass: line-by-line detailed checks
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();

            if (trimmed.startsWith('//') || trimmed.startsWith('/*')) {
                // TODO / FIXME / HACK scanner
                const commentMatch = trimmed.match(/\b(TODO|FIXME|HACK)\b/i);
                if (commentMatch) {
                    const tag = commentMatch[1];
                    const range = new vscode.Range(i, line.indexOf(tag), i, line.indexOf(tag) + tag.length);
                    const diagnostic = new vscode.Diagnostic(
                        range,
                        `Comment contains offline development reminder: [${tag.toUpperCase()}]`,
                        vscode.DiagnosticSeverity.Information
                    );
                    diagnostic.code = 'PERAS004';
                    diagnostic.source = 'Peras Analyzer';
                    diagnostics.push(diagnostic);
                }
                continue;
            }

            // 2. Duplicate usings check
            if (trimmed.startsWith('using ')) {
                const dupUsingMatch = trimmed.match(/^using\s+([\w.]+);/);
                if (dupUsingMatch) {
                    const ns = dupUsingMatch[1];
                    const count = usings.filter(u => u.ns === ns.split('.').pop()).length;
                    if (count > 1) {
                        const range = new vscode.Range(i, line.indexOf(ns), i, line.indexOf(ns) + ns.length);
                        // Only flag duplicates that appear later in the file
                        const firstIdx = usings.findIndex(u => u.ns === ns.split('.').pop());
                        if (firstIdx !== -1 && usings[firstIdx].line < i) {
                            const diagnostic = new vscode.Diagnostic(
                                range,
                                `Duplicate using directive: "${ns}"`,
                                vscode.DiagnosticSeverity.Warning
                            );
                            diagnostic.code = 'PERAS006';
                            diagnostic.source = 'Peras Analyzer';
                            diagnostics.push(diagnostic);
                        }
                    }
                }
            }

            // 3. Naming Conventions check
            // Interface naming check: should start with 'I' and be PascalCase
            const interfaceMatch = trimmed.match(/\binterface\s+(\w+)\b/);
            if (interfaceMatch) {
                const name = interfaceMatch[1];
                if (!name.startsWith('I') || name.length < 2 || name[1] !== name[1].toUpperCase()) {
                    const range = new vscode.Range(i, line.indexOf(name), i, line.indexOf(name) + name.length);
                    const diagnostic = new vscode.Diagnostic(
                        range,
                        `Interface name "${name}" should start with 'I' and use PascalCase (e.g. IRepository)`,
                        vscode.DiagnosticSeverity.Warning
                    );
                    diagnostic.code = 'PERAS002';
                    diagnostic.source = 'Peras Analyzer';
                    diagnostics.push(diagnostic);
                }
            }

            // Class/Struct/Record/Enum naming check: should be PascalCase
            const classMatch = trimmed.match(/\b(class|struct|record|enum)\s+(\w+)\b/);
            if (classMatch) {
                const type = classMatch[1];
                const name = classMatch[2];
                if (name.length > 0 && name[0] !== name[0].toUpperCase()) {
                    const range = new vscode.Range(i, line.indexOf(name), i, line.indexOf(name) + name.length);
                    const diagnostic = new vscode.Diagnostic(
                        range,
                        `${type.toUpperCase()} name "${name}" should use PascalCase (e.g. WeatherService)`,
                        vscode.DiagnosticSeverity.Warning
                    );
                    diagnostic.code = 'PERAS002';
                    diagnostic.source = 'Peras Analyzer';
                    diagnostics.push(diagnostic);
                }
            }

            // 4. Empty catch blocks (Exception swallowing)
            const emptyCatchMatch = trimmed.match(/\bcatch\s*\([^)]*\)\s*\{\s*\}/) || trimmed.match(/\bcatch\s*\{\s*\}/);
            if (emptyCatchMatch) {
                const range = new vscode.Range(i, line.indexOf('catch'), i, line.indexOf('catch') + 5);
                const diagnostic = new vscode.Diagnostic(
                    range,
                    'Empty catch block swallows exceptions. Consider logging or rethrowing the exception.',
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.code = 'PERAS003';
                diagnostic.source = 'Peras Analyzer';
                diagnostics.push(diagnostic);
            }

            // 5. Empty methods check
            const emptyMethodMatch = trimmed.match(/\b(?:public|private|internal|protected)\s+(?:async\s+)?(?:void|Task)\s+(\w+)\s*\([^)]*\)\s*\{\s*\}/);
            if (emptyMethodMatch) {
                const methodName = emptyMethodMatch[1];
                const range = new vscode.Range(i, line.indexOf(methodName), i, line.indexOf(methodName) + methodName.length);
                const diagnostic = new vscode.Diagnostic(
                    range,
                    `Method "${methodName}" has an empty body. Remove or implement the stub.`,
                    vscode.DiagnosticSeverity.Hint
                );
                diagnostic.code = 'PERAS007';
                diagnostic.source = 'Peras Analyzer';
                diagnostics.push(diagnostic);
            }

            // 6. Magic Numbers detection
            const magicNumberMatch = trimmed.match(/\b(?!0|1|2|10|100)\d{2,}\b/);
            if (magicNumberMatch && !trimmed.startsWith('const') && !trimmed.includes('static const') && !trimmed.includes('//') && !trimmed.includes('Port')) {
                const num = magicNumberMatch[1];
                const range = new vscode.Range(i, line.indexOf(num), i, line.indexOf(num) + num.length);
                const diagnostic = new vscode.Diagnostic(
                    range,
                    `Magic number "${num}" detected. Consider declaring a named constant for readability.`,
                    vscode.DiagnosticSeverity.Hint
                );
                diagnostic.code = 'PERAS008';
                diagnostic.source = 'Peras Analyzer';
                diagnostics.push(diagnostic);
            }
        }

        // 7. Unused usings check
        // Check if the namespace imported is referenced anywhere in the file (other than the using line itself)
        usings.forEach(u => {
            const pattern = new RegExp(`\\b${u.ns}\\b`);
            let count = 0;
            for (let i = 0; i < lines.length; i++) {
                if (i === u.line) {
                    continue; // Skip the using line itself
                }
                if (pattern.test(lines[i])) {
                    count++;
                }
            }
            // If the last segment of the namespace is never seen elsewhere in the document
            if (count === 0 && !declaredTypes.includes(u.ns)) {
                const diagnostic = new vscode.Diagnostic(
                    u.range,
                    `Unused using directive: "${u.ns}"`,
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.code = 'PERAS001';
                diagnostic.source = 'Peras Analyzer';
                diagnostics.push(diagnostic);
            }
        });

        return diagnostics;
    }
}
