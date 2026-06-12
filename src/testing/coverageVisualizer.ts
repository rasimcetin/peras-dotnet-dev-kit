import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { XMLParser } from 'fast-xml-parser';

export class CoverageVisualizer {
    private readonly coveredDecorationType: vscode.TextEditorDecorationType;
    private readonly uncoveredDecorationType: vscode.TextEditorDecorationType;

    constructor() {
        this.coveredDecorationType = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            backgroundColor: 'rgba(0, 255, 0, 0.1)',
            overviewRulerColor: 'rgba(0, 255, 0, 0.5)',
            overviewRulerLane: vscode.OverviewRulerLane.Left
        });

        this.uncoveredDecorationType = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            backgroundColor: 'rgba(255, 0, 0, 0.1)',
            overviewRulerColor: 'rgba(255, 0, 0, 0.5)',
            overviewRulerLane: vscode.OverviewRulerLane.Left
        });
    }

    public async visualize(projectPath: string): Promise<void> {
        // Find coverage.cobertura.xml in the TestResults folder
        const projDir = path.dirname(projectPath);
        const testResultsDir = path.join(projDir, 'TestResults');
        if (!fs.existsSync(testResultsDir)) {
            return;
        }

        const dirs = fs.readdirSync(testResultsDir, { withFileTypes: true })
            .filter(d => d.isDirectory())
            .map(d => path.join(testResultsDir, d.name));

        if (dirs.length === 0) {
            return;
        }

        // Get the latest coverage file
        const coverageFiles: string[] = [];
        for (const dir of dirs) {
            const file = path.join(dir, 'coverage.cobertura.xml');
            if (fs.existsSync(file)) {
                coverageFiles.push(file);
            }
        }

        if (coverageFiles.length === 0) {
            return;
        }

        // Read the most recent file (assuming last is most recent due to GUID naming, but ideally stat it)
        const latestCoverageFile = coverageFiles[coverageFiles.length - 1];
        
        try {
            const xmlData = fs.readFileSync(latestCoverageFile, 'utf8');
            const parser = new XMLParser({ ignoreAttributes: false });
            const result = parser.parse(xmlData);

            if (result.coverage && result.coverage.packages && result.coverage.packages.package) {
                const packages = Array.isArray(result.coverage.packages.package) 
                                ? result.coverage.packages.package 
                                : [result.coverage.packages.package];
                
                // Map of filename -> array of covered lines
                const coveredLinesByFile = new Map<string, Set<number>>();
                const uncoveredLinesByFile = new Map<string, Set<number>>();

                for (const pkg of packages) {
                    if (!pkg.classes || !pkg.classes.class) continue;
                    const classes = Array.isArray(pkg.classes.class) ? pkg.classes.class : [pkg.classes.class];
                    for (const cls of classes) {
                        const filename = cls['@_filename'];
                        if (!filename) continue;

                        if (!coveredLinesByFile.has(filename)) coveredLinesByFile.set(filename, new Set());
                        if (!uncoveredLinesByFile.has(filename)) uncoveredLinesByFile.set(filename, new Set());

                        if (cls.lines && cls.lines.line) {
                            const lines = Array.isArray(cls.lines.line) ? cls.lines.line : [cls.lines.line];
                            for (const line of lines) {
                                const num = parseInt(line['@_number']);
                                const hits = parseInt(line['@_hits']);
                                if (hits > 0) {
                                    coveredLinesByFile.get(filename)!.add(num);
                                } else {
                                    uncoveredLinesByFile.get(filename)!.add(num);
                                }
                            }
                        }
                    }
                }

                // Apply to active editors
                for (const editor of vscode.window.visibleTextEditors) {
                    const editorFile = editor.document.uri.fsPath;
                    
                    // Simple path matching
                    const matchFile = Array.from(coveredLinesByFile.keys()).find(k => editorFile.endsWith(k) || k.endsWith(editorFile));
                    if (matchFile) {
                        const covered = Array.from(coveredLinesByFile.get(matchFile)!).map(l => new vscode.Range(l - 1, 0, l - 1, 0));
                        const uncovered = Array.from(uncoveredLinesByFile.get(matchFile)!).map(l => new vscode.Range(l - 1, 0, l - 1, 0));

                        editor.setDecorations(this.coveredDecorationType, covered);
                        editor.setDecorations(this.uncoveredDecorationType, uncovered);
                    }
                }
            }

        } catch (e) {
            console.error('Failed to parse coverage XML', e);
        }
    }
}
