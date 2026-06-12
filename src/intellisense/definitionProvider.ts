import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class CSharpDefinitionProvider implements vscode.DefinitionProvider {
    public async provideDefinition(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): Promise<vscode.Location | vscode.Location[] | vscode.LocationLink[] | null> {
        const range = document.getWordRangeAtPosition(position);
        if (!range) {
            return null;
        }

        const symbol = document.getText(range);
        
        // 1. Search in current file first
        const currentFileLocation = this.searchInContent(document.uri, document.getText(), symbol);
        if (currentFileLocation) {
            return currentFileLocation;
        }

        // 2. Search in all workspace C# files
        const uris = await vscode.workspace.findFiles('**/*.cs', '**/bin/**,**/obj/**,**/node_modules/**');
        const locations: vscode.Location[] = [];

        for (const uri of uris) {
            if (token.isCancellationRequested) {
                return null;
            }

            try {
                // Skip reading current file again
                if (uri.fsPath === document.uri.fsPath) {
                    continue;
                }
                const content = fs.readFileSync(uri.fsPath, 'utf8');
                const loc = this.searchInContent(uri, content, symbol);
                if (loc) {
                    locations.push(loc);
                }
            } catch {
                // Ignore file read errors
            }
        }

        return locations;
    }

    private searchInContent(uri: vscode.Uri, content: string, symbol: string): vscode.Location | null {
        const lines = content.split(/\r?\n/);

        // Regex for type definitions: class, interface, struct, enum, record
        const typeRegex = new RegExp(`\\b(class|interface|struct|enum|record)\\s+${symbol}\\b`);
        // Regex for constructors or methods
        const methodRegex = new RegExp(`\\b${symbol}\\s*\\(`);
        // Regex for properties
        const propRegex = new RegExp(`\\b${symbol}\\s*\\{\\s*(get|set)`);

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            
            // Check type declaration
            if (typeRegex.test(line)) {
                const charPos = line.indexOf(symbol);
                return new vscode.Location(uri, new vscode.Position(i, charPos));
            }

            // Check constructor/method declaration
            if (methodRegex.test(line) && (line.includes('public') || line.includes('private') || line.includes('internal') || line.includes('protected') || line.includes('void') || line.includes('Task'))) {
                const charPos = line.indexOf(symbol);
                return new vscode.Location(uri, new vscode.Position(i, charPos));
            }

            // Check property declaration
            if (propRegex.test(line) && (line.includes('public') || line.includes('private') || line.includes('internal') || line.includes('protected'))) {
                const charPos = line.indexOf(symbol);
                return new vscode.Location(uri, new vscode.Position(i, charPos));
            }
        }

        return null;
    }
}

export class CSharpReferenceProvider implements vscode.ReferenceProvider {
    public async provideReferences(
        document: vscode.TextDocument,
        position: vscode.Position,
        context: vscode.ReferenceContext,
        token: vscode.CancellationToken
    ): Promise<vscode.Location[] | null> {
        const range = document.getWordRangeAtPosition(position);
        if (!range) {
            return null;
        }

        const symbol = document.getText(range);
        const uris = await vscode.workspace.findFiles('**/*.cs', '**/bin/**,**/obj/**,**/node_modules/**');
        const locations: vscode.Location[] = [];

        for (const uri of uris) {
            if (token.isCancellationRequested) {
                return null;
            }

            try {
                const content = fs.readFileSync(uri.fsPath, 'utf8');
                const lines = content.split(/\r?\n/);
                const refRegex = new RegExp(`\\b${symbol}\\b`);

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    if (refRegex.test(line)) {
                        // Skip if it is a declaration line we are trying to find references for, if user excluded declaration
                        if (!context.includeDeclaration) {
                            const isDeclaration = 
                                new RegExp(`\\b(class|interface|struct|enum|record)\\s+${symbol}\\b`).test(line) ||
                                (new RegExp(`\\b${symbol}\\s*\\(`).test(line) && (line.includes('public') || line.includes('private') || line.includes('void') || line.includes('Task')));
                            if (isDeclaration && uri.fsPath === document.uri.fsPath && i === position.line) {
                                continue;
                            }
                        }

                        // Find all occurrences on the same line
                        let index = line.indexOf(symbol);
                        while (index !== -1) {
                            locations.push(new vscode.Location(uri, new vscode.Position(i, index)));
                            index = line.indexOf(symbol, index + symbol.length);
                        }
                    }
                }
            } catch {
                // Ignore file read errors
            }
        }

        return locations;
    }
}
