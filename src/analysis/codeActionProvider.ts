import * as vscode from 'vscode';

export class CSharpCodeActionProvider implements vscode.CodeActionProvider {
    public static readonly providedCodeActionKinds = [
        vscode.CodeActionKind.QuickFix,
        vscode.CodeActionKind.Refactor
    ];

    public provideCodeActions(
        document: vscode.TextDocument,
        range: vscode.Range,
        context: vscode.CodeActionContext,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.CodeAction[]> {
        const actions: vscode.CodeAction[] = [];

        // Check for specific diagnostic codes from Peras Analyzer
        context.diagnostics.forEach(diagnostic => {
            if (diagnostic.code === 'PERAS001') { // Unused using
                actions.push(this.createRemoveUsingFix(document, diagnostic));
                actions.push(this.createSortUsingsFix(document));
            } else if (diagnostic.code === 'PERAS003') { // Empty catch
                actions.push(this.createEmptyCatchFix(document, diagnostic));
            } else if (diagnostic.code === 'PERAS006') { // Duplicate using
                actions.push(this.createRemoveUsingFix(document, diagnostic));
            }
        });

        // Refactor Actions (always available if there's a selection)
        if (!range.isEmpty) {
            actions.push(this.createWrapInTryCatchRefactor(document, range));
            actions.push(this.createExtractMethodRefactor(document, range));
        }

        return actions;
    }

    /**
     * Quick Fix: Removes an unused or duplicate using statement line.
     */
    private createRemoveUsingFix(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction {
        const action = new vscode.CodeAction('Remove unused using directive', vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];
        action.isPreferred = true;

        const edit = new vscode.WorkspaceEdit();
        // Remove the entire line containing the using
        const line = document.lineAt(diagnostic.range.start.line);
        const lineRange = new vscode.Range(line.lineNumber, 0, line.lineNumber + 1, 0);
        edit.delete(document.uri, lineRange);
        action.edit = edit;

        return action;
    }

    /**
     * Quick Fix: Sorts all using statements alphabetically.
     */
    private createSortUsingsFix(document: vscode.TextDocument): vscode.CodeAction {
        const action = new vscode.CodeAction('Sort using directives alphabetically', vscode.CodeActionKind.QuickFix);
        
        const edit = new vscode.WorkspaceEdit();
        const text = document.getText();
        const lines = text.split(/\r?\n/);
        
        const usings: { lineNum: number; text: string }[] = [];
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].trim().startsWith('using ') && lines[i].trim().endsWith(';')) {
                usings.push({ lineNum: i, text: lines[i] });
            }
        }

        if (usings.length > 1) {
            // Sort usings
            const sortedUsings = [...usings].sort((a, b) => a.text.localeCompare(b.text));
            
            // Replace each using with its sorted counterpart
            usings.forEach((orig, idx) => {
                const range = new vscode.Range(orig.lineNum, 0, orig.lineNum, orig.text.length);
                edit.replace(document.uri, range, sortedUsings[idx].text);
            });
        }

        action.edit = edit;
        return action;
    }

    /**
     * Quick Fix: Replaces an empty catch block with a catch block that throws.
     */
    private createEmptyCatchFix(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction {
        const action = new vscode.CodeAction('Throw caught exception', vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];

        const edit = new vscode.WorkspaceEdit();
        const line = document.lineAt(diagnostic.range.start.line);
        const text = line.text;

        // Replace catch {...} or catch() {...} with throw;
        let newText = text;
        if (text.includes('{}')) {
            newText = text.replace('{}', '{\n        throw;\n    }');
        } else if (text.includes('{ }')) {
            newText = text.replace('{ }', '{\n        throw;\n    }');
        } else {
            // Default replace catch with throw
            const catchIdx = text.indexOf('catch');
            if (catchIdx !== -1) {
                const openBraceIdx = text.indexOf('{', catchIdx);
                const closeBraceIdx = text.indexOf('}', openBraceIdx);
                if (openBraceIdx !== -1 && closeBraceIdx !== -1) {
                    newText = text.substring(0, openBraceIdx + 1) + '\n        throw;\n    ' + text.substring(closeBraceIdx);
                }
            }
        }

        const range = new vscode.Range(line.lineNumber, 0, line.lineNumber, text.length);
        edit.replace(document.uri, range, newText);
        action.edit = edit;

        return action;
    }

    /**
     * Refactoring: Wraps the selected text block in a try-catch block.
     */
    private createWrapInTryCatchRefactor(document: vscode.TextDocument, range: vscode.Range): vscode.CodeAction {
        const action = new vscode.CodeAction('Wrap in try-catch block', vscode.CodeActionKind.Refactor);
        
        const edit = new vscode.WorkspaceEdit();
        const selectedText = document.getText(range);

        // Simple formatting/indentation
        const tryCatchText = `try\n{\n    ${selectedText.replace(/\n/g, '\n    ')}\n}\ncatch (Exception ex)\n{\n    throw;\n}`;

        edit.replace(document.uri, range, tryCatchText);
        action.edit = edit;

        return action;
    }

    /**
     * Refactoring: Stub for Extract Method.
     */
    private createExtractMethodRefactor(document: vscode.TextDocument, range: vscode.Range): vscode.CodeAction {
        const action = new vscode.CodeAction('Extract Method', vscode.CodeActionKind.RefactorExtract);
        const edit = new vscode.WorkspaceEdit();
        const selectedText = document.getText(range);

        // Very basic stub: replace selected text with a method call and put the method below.
        const methodName = "ExtractedMethod";
        const replacement = `${methodName}();`;
        
        // Find end of current method/block ideally. For offline stub, we just replace it and add it at the end of the file.
        // A real implementation would parse the AST and insert it nicely.
        const fullReplacement = `${replacement}\n\n// TODO: Move this extracted method to the correct scope\nprivate void ${methodName}()\n{\n    ${selectedText.replace(/\n/g, '\n    ')}\n}`;
        
        edit.replace(document.uri, range, fullReplacement);
        action.edit = edit;

        return action;
    }
}
