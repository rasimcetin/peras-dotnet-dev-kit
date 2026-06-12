import * as vscode from 'vscode';

export class CSharpCompletionProvider implements vscode.CompletionItemProvider {
    // List of standard C# keywords
    private readonly keywords = [
        'abstract', 'as', 'async', 'await', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 
        'checked', 'class', 'const', 'continue', 'decimal', 'default', 'delegate', 'do', 'double', 
        'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally', 'fixed', 'float', 'for', 
        'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface', 'internal', 'is', 'lock', 
        'long', 'namespace', 'new', 'null', 'object', 'operator', 'out', 'override', 'params', 
        'private', 'protected', 'public', 'readonly', 'record', 'ref', 'return', 'sbyte', 'sealed', 
        'short', 'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw', 
        'true', 'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'var', 
        'virtual', 'void', 'volatile', 'when', 'where', 'while', 'yield'
    ];

    // Common .NET types
    private readonly commonTypes = [
        { label: 'Console', desc: 'Represents the standard input, output, and error streams for console applications.' },
        { label: 'String', desc: 'Represents text as a sequence of UTF-16 code units.' },
        { label: 'Int32', desc: 'Represents a 32-bit signed integer.' },
        { label: 'List<T>', desc: 'Represents a strongly typed list of objects that can be accessed by index.' },
        { label: 'Dictionary<TKey, TValue>', desc: 'Represents a collection of keys and values.' },
        { label: 'Task', desc: 'Represents an asynchronous operation.' },
        { label: 'Task<TResult>', desc: 'Represents an asynchronous operation that can return a value.' },
        { label: 'IEnumerable<T>', desc: 'Exposes the enumerator, which supports a simple iteration over a collection of a specified type.' },
        { label: 'ICollection<T>', desc: 'Defines methods to manipulate generic collections.' },
        { label: 'ILogger', desc: 'Represents a type used to perform logging.' },
        { label: 'HttpClient', desc: 'Provides a class for sending HTTP requests and receiving HTTP responses from a resource identified by a URI.' },
        { label: 'JsonSerializer', desc: 'Provides functionality to serialize objects or value types to JSON and to deserialize JSON into objects or value types.' },
        { label: 'StringBuilder', desc: 'Represents a mutable string of characters.' },
        { label: 'DateTime', desc: 'Represents an instant in time, typically expressed as a date and time of day.' },
        { label: 'TimeSpan', desc: 'Represents a time interval.' },
        { label: 'Guid', desc: 'Represents a globally unique identifier (GUID).' },
        { label: 'Environment', desc: 'Provides information about, and means to manipulate, the current environment and platform.' },
        { label: 'File', desc: 'Provides static methods for the creation, copying, deletion, moving, and opening of a single file.' },
        { label: 'Directory', desc: 'Exposes static methods for creating, moving, and enumerating through directories and subdirectories.' },
        { label: 'Path', desc: 'Performs operations on String instances that contain file or directory path information.' }
    ];

    // Common .NET namespaces
    private readonly commonNamespaces = [
        'System',
        'System.Collections.Generic',
        'System.Linq',
        'System.Threading.Tasks',
        'System.IO',
        'System.Text',
        'System.Text.Json',
        'System.Net.Http',
        'Microsoft.AspNetCore.Mvc',
        'Microsoft.AspNetCore.Builder',
        'Microsoft.Extensions.Logging',
        'Microsoft.Extensions.DependencyInjection'
    ];

    // Common C# snippets
    private readonly snippets = [
        { label: 'prop', body: 'public ${1:int} ${2:MyProperty} { get; set; }', desc: 'Auto-implemented property' },
        { label: 'propfull', body: 'private ${1:int} ${2:_myVar};\npublic ${1:int} ${3:MyProperty}\n{\n    get => ${2:_myVar};\n    set => ${2:_myVar} = value;\n}', desc: 'Property with backing field' },
        { label: 'ctor', body: 'public ${1:ClassName}()\n{\n    $0\n}', desc: 'Constructor' },
        { label: 'cw', body: 'Console.WriteLine($1);', desc: 'Console.WriteLine' },
        { label: 'class', body: 'public class ${1:MyClass}\n{\n    $0\n}', desc: 'Class declaration' },
        { label: 'interface', body: 'public interface I${1:MyInterface}\n{\n    $0\n}', desc: 'Interface declaration' },
        { label: 'struct', body: 'public struct ${1:MyStruct}\n{\n    $0\n}', desc: 'Struct declaration' },
        { label: 'enum', body: 'public enum ${1:MyEnum}\n{\n    $0\n}', desc: 'Enum declaration' },
        { label: 'for', body: 'for (int i = 0; i < ${1:length}; i++)\n{\n    $0\n}', desc: 'for loop' },
        { label: 'foreach', body: 'foreach (var ${1:item} in ${2:collection})\n{\n    $0\n}', desc: 'foreach loop' },
        { label: 'try', body: 'try\n{\n    $1\n}\ncatch (${2:Exception} ex)\n{\n    $0\n}', desc: 'try-catch block' },
        { label: 'switch', body: 'switch (${1:expression})\n{\n    case ${2:value}:\n        $0\n        break;\n    default:\n        break;\n}', desc: 'switch statement' }
    ];

    public provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.CompletionContext
    ): vscode.ProviderResult<vscode.CompletionItem[] | vscode.CompletionList> {
        const items: vscode.CompletionItem[] = [];
        const lineText = document.lineAt(position.line).text;
        const lineUntilCursor = lineText.substring(0, position.character);

        // 1. Context-aware completions: 'using '
        if (/\busing\s+[\w.]*$/.test(lineUntilCursor)) {
            this.commonNamespaces.forEach(ns => {
                const item = new vscode.CompletionItem(ns, vscode.CompletionItemKind.Module);
                item.detail = 'Namespace';
                item.documentation = new vscode.MarkdownString(`Import the \`${ns}\` namespace.`);
                item.sortText = '0_' + ns;
                items.push(item);
            });
            return items;
        }

        // 2. Context-aware completions: 'new '
        if (/\bnew\s+[\w<>, ]*$/.test(lineUntilCursor)) {
            this.commonTypes.forEach(t => {
                const item = new vscode.CompletionItem(t.label.split('<')[0], vscode.CompletionItemKind.Class);
                item.detail = t.label;
                item.documentation = new vscode.MarkdownString(t.desc);
                item.insertText = new vscode.SnippetString(t.label.includes('<') ? `${t.label.split('<')[0]}<$1>($2)` : `${t.label}($1)`);
                item.sortText = '0_' + t.label;
                items.push(item);
            });
            return items;
        }

        // 3. Member invocation: '.' after a known type
        if (lineUntilCursor.endsWith('.')) {
            // Check preceding word
            const match = lineUntilCursor.match(/(\w+)\.$/);
            if (match) {
                const typeName = match[1];
                const members = this.getTypeMembers(typeName);
                members.forEach(m => {
                    const item = new vscode.CompletionItem(m.name, m.kind);
                    item.detail = m.signature;
                    item.documentation = new vscode.MarkdownString(m.desc);
                    if (m.kind === vscode.CompletionItemKind.Method) {
                        item.insertText = new vscode.SnippetString(m.name + '($1)');
                    }
                    items.push(item);
                });
                return items;
            }
        }

        // 4. Default: Keywords
        this.keywords.forEach(kw => {
            const item = new vscode.CompletionItem(kw, vscode.CompletionItemKind.Keyword);
            item.sortText = '2_' + kw;
            items.push(item);
        });

        // 5. Default: Common types
        this.commonTypes.forEach(t => {
            const item = new vscode.CompletionItem(t.label, vscode.CompletionItemKind.Class);
            item.detail = t.label;
            item.documentation = new vscode.MarkdownString(t.desc);
            item.sortText = '1_' + t.label;
            items.push(item);
        });

        // 6. Default: Snippets
        this.snippets.forEach(s => {
            const item = new vscode.CompletionItem(s.label, vscode.CompletionItemKind.Snippet);
            item.detail = s.desc;
            item.insertText = new vscode.SnippetString(s.body);
            item.documentation = new vscode.MarkdownString(`Snippet: \n\`\`\`csharp\n${s.body}\n\`\`\``);
            item.sortText = '3_' + s.label;
            items.push(item);
        });

        return items;
    }

    /**
     * Stub helper to return mock members for standard types in offline mode.
     */
    private getTypeMembers(typeName: string): { name: string, kind: vscode.CompletionItemKind, signature: string, desc: string }[] {
        switch (typeName.toLowerCase()) {
            case 'console':
                return [
                    { name: 'WriteLine', kind: vscode.CompletionItemKind.Method, signature: 'void Console.WriteLine(string value)', desc: 'Writes the specified data, followed by the current line terminator, to the standard output stream.' },
                    { name: 'Write', kind: vscode.CompletionItemKind.Method, signature: 'void Console.Write(string value)', desc: 'Writes the text representation of the specified value to the standard output stream.' },
                    { name: 'ReadLine', kind: vscode.CompletionItemKind.Method, signature: 'string Console.ReadLine()', desc: 'Reads the next line of characters from the standard input stream.' },
                    { name: 'ReadKey', kind: vscode.CompletionItemKind.Method, signature: 'ConsoleKeyInfo Console.ReadKey()', desc: 'Obtains the next character or function key pressed by the user.' },
                    { name: 'Clear', kind: vscode.CompletionItemKind.Method, signature: 'void Console.Clear()', desc: 'Clears the console buffer and corresponding console window of display information.' }
                ];
            case 'string':
                return [
                    { name: 'IsNullOrEmpty', kind: vscode.CompletionItemKind.Method, signature: 'bool string.IsNullOrEmpty(string value)', desc: 'Indicates whether the specified string is null or an empty string.' },
                    { name: 'IsNullOrWhiteSpace', kind: vscode.CompletionItemKind.Method, signature: 'bool string.IsNullOrWhiteSpace(string value)', desc: 'Indicates whether a specified string is null, empty, or consists only of white-space characters.' },
                    { name: 'Format', kind: vscode.CompletionItemKind.Method, signature: 'string string.Format(string format, params object[] args)', desc: 'Replaces the format item in a specified string with the string representation of a corresponding object.' },
                    { name: 'Join', kind: vscode.CompletionItemKind.Method, signature: 'string string.Join(string separator, IEnumerable<string> values)', desc: 'Concatenates the members of a constructed, generic IEnumerable collection, using the specified separator between each member.' },
                    { name: 'Concat', kind: vscode.CompletionItemKind.Method, signature: 'string string.Concat(object arg0)', desc: 'Creates the string representation of a specified object.' }
                ];
            case 'task':
                return [
                    { name: 'Run', kind: vscode.CompletionItemKind.Method, signature: 'Task Task.Run(Action action)', desc: 'Queues the specified work to run on the ThreadPool and returns a Task object.' },
                    { name: 'Delay', kind: vscode.CompletionItemKind.Method, signature: 'Task Task.Delay(int millisecondsDelay)', desc: 'Creates a task that will complete after a time delay.' },
                    { name: 'WhenAll', kind: vscode.CompletionItemKind.Method, signature: 'Task Task.WhenAll(params Task[] tasks)', desc: 'Creates a task that will complete when all of the Task objects in an array have completed.' },
                    { name: 'CompletedTask', kind: vscode.CompletionItemKind.Property, signature: 'Task Task.CompletedTask { get; }', desc: 'Gets a task that has already completed successfully.' }
                ];
            case 'path':
                return [
                    { name: 'Combine', kind: vscode.CompletionItemKind.Method, signature: 'string Path.Combine(string path1, string path2)', desc: 'Combines two strings into a path.' },
                    { name: 'GetExtension', kind: vscode.CompletionItemKind.Method, signature: 'string Path.GetExtension(string path)', desc: 'Returns the extension of the specified path string.' },
                    { name: 'GetFileName', kind: vscode.CompletionItemKind.Method, signature: 'string Path.GetFileName(string path)', desc: 'Returns the file name and extension of the specified path string.' },
                    { name: 'GetDirectoryName', kind: vscode.CompletionItemKind.Method, signature: 'string Path.GetDirectoryName(string path)', desc: 'Returns the directory information for the specified path string.' }
                ];
            case 'file':
                return [
                    { name: 'Exists', kind: vscode.CompletionItemKind.Method, signature: 'bool File.Exists(string path)', desc: 'Determines whether the specified file exists.' },
                    { name: 'ReadAllText', kind: vscode.CompletionItemKind.Method, signature: 'string File.ReadAllText(string path)', desc: 'Opens a text file, reads all the text in the file, and then closes the file.' },
                    { name: 'WriteAllText', kind: vscode.CompletionItemKind.Method, signature: 'void File.WriteAllText(string path, string contents)', desc: 'Creates a new file, writes the specified string to the file, and then closes the file.' },
                    { name: 'AppendAllText', kind: vscode.CompletionItemKind.Method, signature: 'void File.AppendAllText(string path, string contents)', desc: 'Opens a file, appends the specified string to the file, and then closes the file.' }
                ];
            default:
                return [
                    { name: 'ToString', kind: vscode.CompletionItemKind.Method, signature: 'string ToString()', desc: 'Returns a string that represents the current object.' },
                    { name: 'Equals', kind: vscode.CompletionItemKind.Method, signature: 'bool Equals(object obj)', desc: 'Determines whether the specified object is equal to the current object.' },
                    { name: 'GetHashCode', kind: vscode.CompletionItemKind.Method, signature: 'int GetHashCode()', desc: 'Serves as the default hash function.' },
                    { name: 'GetType', kind: vscode.CompletionItemKind.Method, signature: 'Type GetType()', desc: 'Gets the Type of the current instance.' }
                ];
        }
    }
}
