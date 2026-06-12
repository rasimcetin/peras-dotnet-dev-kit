import * as vscode from 'vscode';
import * as path from 'path';

export class CSharpRenameProvider implements vscode.RenameProvider {
    async provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string, token: vscode.CancellationToken): Promise<vscode.WorkspaceEdit | null> {
        const wordRange = document.getWordRangeAtPosition(position);
        if (!wordRange) {
            return null;
        }

        const oldName = document.getText(wordRange);
        if (oldName === newName) {
            return null;
        }

        const workspaceEdit = new vscode.WorkspaceEdit();

        // Very basic global rename across all C# files in workspace
        // This is a naive regex-based replacement since we lack a full compiler semantic model
        const uris = await vscode.workspace.findFiles('**/*.cs', '**/bin/**,**/obj/**,**/node_modules/**');
        
        // Escape oldName for regex
        const escapedOldName = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b${escapedOldName}\\b`, 'g');

        for (const uri of uris) {
            if (token.isCancellationRequested) {
                break;
            }

            try {
                // If the document is open, we can read it via workspace
                const doc = await vscode.workspace.openTextDocument(uri);
                const text = doc.getText();
                let match;
                while ((match = regex.exec(text)) !== null) {
                    const startPos = doc.positionAt(match.index);
                    const endPos = doc.positionAt(match.index + oldName.length);
                    workspaceEdit.replace(uri, new vscode.Range(startPos, endPos), newName);
                }
            } catch (e) {
                console.error(`Failed to apply rename in file ${uri.fsPath}`, e);
            }
        }

        return workspaceEdit;
    }

    async prepareRename?(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Range | { range: vscode.Range; placeholder: string; } | null> {
        const wordRange = document.getWordRangeAtPosition(position);
        if (!wordRange) {
            throw new Error("You cannot rename this element.");
        }
        return {
            range: wordRange,
            placeholder: document.getText(wordRange)
        };
    }
}
