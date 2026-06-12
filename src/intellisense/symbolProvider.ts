import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class CSharpDocumentSymbolProvider implements vscode.DocumentSymbolProvider {
    public provideDocumentSymbols(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.DocumentSymbol[]> {
        return this.parseDocument(document);
    }

    private parseDocument(document: vscode.TextDocument): vscode.DocumentSymbol[] {
        const symbols: vscode.DocumentSymbol[] = [];
        const lineCount = document.lineCount;

        // Simple state stack to build hierarchical trees (e.g. Namespace -> Class -> Method)
        let currentNamespace: vscode.DocumentSymbol | undefined;
        let currentClass: vscode.DocumentSymbol | undefined;

        // Regex patterns
        const namespaceRegex = /^\s*namespace\s+([\w.]+)/;
        const classRegex = /^\s*(?:public|private|internal|protected)?\s*(?:static|abstract|sealed|partial)?\s*class\s+(\w+)/;
        const interfaceRegex = /^\s*(?:public|private|internal|protected)?\s*interface\s+(\w+)/;
        const structRegex = /^\s*(?:public|private|internal|protected)?\s*(?:readonly)?\s*struct\s+(\w+)/;
        const enumRegex = /^\s*(?:public|private|internal|protected)?\s*enum\s+(\w+)/;
        const recordRegex = /^\s*(?:public|private|internal|protected)?\s*(?:sealed)?\s*record\s+(?:struct\s+)?(\w+)/;
        const methodRegex = /^\s*(?:public|private|internal|protected|static|virtual|override|abstract|async)?\s*(?:[\w<>\[\],\s]+)\s+(\w+)\s*\(/;
        const propertyRegex = /^\s*(?:public|private|internal|protected)?\s*(?:static|virtual|override)?\s*(?:[\w<>\[\],?]+)\s+(\w+)\s*\{\s*(?:get|set)/;
        const fieldRegex = /^\s*(?:public|private|internal|protected)?\s*(?:static|readonly|const)?\s*(?:[\w<>\[\],?]+)\s+(\w+)\s*(?:;|=)/;

        for (let i = 0; i < lineCount; i++) {
            const line = document.lineAt(i);
            const text = line.text;

            // Skip comment/empty lines
            if (/^\s*\/\//.test(text) || /^\s*$/.test(text)) {
                continue;
            }

            // Namespace
            let match = namespaceRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                
                const namespaceSym = new vscode.DocumentSymbol(
                    name,
                    'namespace',
                    vscode.SymbolKind.Namespace,
                    range,
                    selectionRange
                );
                
                symbols.push(namespaceSym);
                currentNamespace = namespaceSym;
                currentClass = undefined; // reset class context
                continue;
            }

            // Class
            match = classRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                
                const classSym = new vscode.DocumentSymbol(
                    name,
                    'class',
                    vscode.SymbolKind.Class,
                    range,
                    selectionRange
                );

                if (currentNamespace) {
                    currentNamespace.children.push(classSym);
                } else {
                    symbols.push(classSym);
                }
                currentClass = classSym;
                continue;
            }

            // Interface
            match = interfaceRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const intfSym = new vscode.DocumentSymbol(
                    name,
                    'interface',
                    vscode.SymbolKind.Interface,
                    range,
                    selectionRange
                );

                if (currentNamespace) {
                    currentNamespace.children.push(intfSym);
                } else {
                    symbols.push(intfSym);
                }
                currentClass = intfSym; // treats interface like a class container for members
                continue;
            }

            // Record
            match = recordRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const recSym = new vscode.DocumentSymbol(
                    name,
                    'record',
                    vscode.SymbolKind.Struct,
                    range,
                    selectionRange
                );

                if (currentNamespace) {
                    currentNamespace.children.push(recSym);
                } else {
                    symbols.push(recSym);
                }
                currentClass = recSym;
                continue;
            }

            // Struct
            match = structRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const structSym = new vscode.DocumentSymbol(
                    name,
                    'struct',
                    vscode.SymbolKind.Struct,
                    range,
                    selectionRange
                );

                if (currentNamespace) {
                    currentNamespace.children.push(structSym);
                } else {
                    symbols.push(structSym);
                }
                currentClass = structSym;
                continue;
            }

            // Enum
            match = enumRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const enumSym = new vscode.DocumentSymbol(
                    name,
                    'enum',
                    vscode.SymbolKind.Enum,
                    range,
                    selectionRange
                );

                if (currentNamespace) {
                    currentNamespace.children.push(enumSym);
                } else {
                    symbols.push(enumSym);
                }
                currentClass = undefined; // Enums contain fields, not standard classes
                continue;
            }

            // Member: Method (requires class context)
            match = methodRegex.exec(text);
            if (match && !text.includes('class ') && !text.includes('namespace ')) {
                const name = match[1];
                if (['if', 'for', 'foreach', 'while', 'switch', 'catch', 'using', 'lock'].includes(name)) {
                    continue; // Skip flow control keywords
                }
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const methodSym = new vscode.DocumentSymbol(
                    name,
                    'method',
                    vscode.SymbolKind.Method,
                    range,
                    selectionRange
                );

                if (currentClass) {
                    currentClass.children.push(methodSym);
                } else if (currentNamespace) {
                    currentNamespace.children.push(methodSym);
                } else {
                    symbols.push(methodSym);
                }
                continue;
            }

            // Member: Property (requires class context)
            match = propertyRegex.exec(text);
            if (match) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const propSym = new vscode.DocumentSymbol(
                    name,
                    'property',
                    vscode.SymbolKind.Property,
                    range,
                    selectionRange
                );

                if (currentClass) {
                    currentClass.children.push(propSym);
                } else {
                    symbols.push(propSym);
                }
                continue;
            }

            // Member: Field
            match = fieldRegex.exec(text);
            if (match && currentClass && !text.includes('return ') && !text.includes('throw ')) {
                const name = match[1];
                const range = new vscode.Range(i, 0, i, text.length);
                const selectionRange = new vscode.Range(i, text.indexOf(name), i, text.indexOf(name) + name.length);
                const fieldSym = new vscode.DocumentSymbol(
                    name,
                    'field',
                    vscode.SymbolKind.Field,
                    range,
                    selectionRange
                );

                currentClass.children.push(fieldSym);
                continue;
            }
        }

        // Complete the ranges of classes and namespaces to span until the end of the document
        // (A simple approach since regex-based parser doesn't do block brace counting)
        symbols.forEach(sym => {
            if (sym.kind === vscode.SymbolKind.Namespace || sym.kind === vscode.SymbolKind.Class || sym.kind === vscode.SymbolKind.Interface) {
                sym.range = new vscode.Range(sym.range.start.line, sym.range.start.character, lineCount - 1, 100);
                sym.children.forEach(child => {
                    if (child.kind === vscode.SymbolKind.Class || child.kind === vscode.SymbolKind.Struct) {
                        child.range = new vscode.Range(child.range.start.line, child.range.start.character, lineCount - 1, 100);
                    }
                });
            }
        });

        return symbols;
    }
}

export class CSharpWorkspaceSymbolProvider implements vscode.WorkspaceSymbolProvider {
    private symbolCache: Map<string, vscode.SymbolInformation[]> = new Map();

    public async provideWorkspaceSymbols(
        query: string,
        token: vscode.CancellationToken
    ): Promise<vscode.SymbolInformation[]> {
        const results: vscode.SymbolInformation[] = [];
        const csFiles = await vscode.workspace.findFiles('**/*.cs', '**/bin/**,**/obj/**,**/node_modules/**');

        for (const file of csFiles) {
            if (token.isCancellationRequested) {
                return [];
            }

            let fileSymbols = this.symbolCache.get(file.fsPath);
            if (!fileSymbols) {
                fileSymbols = await this.parseFileSymbols(file);
                this.symbolCache.set(file.fsPath, fileSymbols);
            }

            // Filter by query (case insensitive fuzzy match)
            const lowerQuery = query.toLowerCase();
            fileSymbols.forEach(sym => {
                if (sym.name.toLowerCase().includes(lowerQuery)) {
                    results.push(sym);
                }
            });
        }

        return results;
    }

    private async parseFileSymbols(fileUri: vscode.Uri): Promise<vscode.SymbolInformation[]> {
        const symbols: vscode.SymbolInformation[] = [];
        try {
            const content = fs.readFileSync(fileUri.fsPath, 'utf8');
            const lines = content.split(/\r?\n/);
            
            const classRegex = /^\s*(?:public|private|internal|protected)?\s*(?:static|abstract|sealed|partial)?\s*class\s+(\w+)/;
            const interfaceRegex = /^\s*(?:public|private|internal|protected)?\s*interface\s+(\w+)/;
            const structRegex = /^\s*(?:public|private|internal|protected)?\s*(?:readonly)?\s*struct\s+(\w+)/;
            const methodRegex = /^\s*(?:public|private|internal|protected|static|virtual|override|abstract|async)?\s*(?:[\w<>\[\],\s]+)\s+(\w+)\s*\(/;

            lines.forEach((text, i) => {
                let match = classRegex.exec(text);
                if (match) {
                    symbols.push(new vscode.SymbolInformation(
                        match[1],
                        vscode.SymbolKind.Class,
                        '',
                        new vscode.Location(fileUri, new vscode.Position(i, text.indexOf(match[1])))
                    ));
                    return;
                }

                match = interfaceRegex.exec(text);
                if (match) {
                    symbols.push(new vscode.SymbolInformation(
                        match[1],
                        vscode.SymbolKind.Interface,
                        '',
                        new vscode.Location(fileUri, new vscode.Position(i, text.indexOf(match[1])))
                    ));
                    return;
                }

                match = structRegex.exec(text);
                if (match) {
                    symbols.push(new vscode.SymbolInformation(
                        match[1],
                        vscode.SymbolKind.Struct,
                        '',
                        new vscode.Location(fileUri, new vscode.Position(i, text.indexOf(match[1])))
                    ));
                    return;
                }

                match = methodRegex.exec(text);
                if (match) {
                    const name = match[1];
                    if (!['if', 'for', 'foreach', 'while', 'switch', 'catch', 'using', 'lock'].includes(name)) {
                        symbols.push(new vscode.SymbolInformation(
                            name,
                            vscode.SymbolKind.Method,
                            '',
                            new vscode.Location(fileUri, new vscode.Position(i, text.indexOf(name)))
                        ));
                    }
                }
            });
        } catch {
            // Ignore parse errors for workspace cache robustness
        }
        return symbols;
    }
}
