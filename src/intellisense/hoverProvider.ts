import * as vscode from 'vscode';

export class CSharpHoverProvider implements vscode.HoverProvider {
    private readonly hoverDb: Record<string, { signature: string; desc: string; example?: string }> = {
        // Keywords
        'abstract': {
            signature: 'modifier abstract',
            desc: 'Indicates that the class, method, or property being modified is missing implementation and must be implemented in derived classes.',
            example: 'public abstract class Shape { public abstract void Draw(); }'
        },
        'async': {
            signature: 'modifier async',
            desc: 'Indicates that a method, lambda expression, or anonymous method is asynchronous. Use the `await` operator inside it.',
            example: 'public async Task<int> FetchDataAsync() { return await Task.FromResult(42); }'
        },
        'await': {
            signature: 'operator await',
            desc: 'Suspends the evaluation of the enclosing async method until the asynchronous operation represented by its operand completes.',
            example: 'var result = await client.GetStringAsync("https://example.com");'
        },
        'class': {
            signature: 'keyword class',
            desc: 'Declares a class type, which represents a reference-type structure containing fields, methods, properties, and constructors.',
            example: 'public class Person { public string Name { get; set; } }'
        },
        'interface': {
            signature: 'keyword interface',
            desc: 'Declares an interface, which defines a contract that implementing classes or structs must fulfill.',
            example: 'public interface IRepository<T> { Task<T> GetByIdAsync(int id); }'
        },
        'struct': {
            signature: 'keyword struct',
            desc: 'Declares a structure type, which represents a value-type structure suitable for small data structures.',
            example: 'public struct Point { public int X; public int Y; }'
        },
        'record': {
            signature: 'keyword record',
            desc: 'Declares a record type (C# 9+), which is a reference or value type that provides built-in functionality for data encapsulation and value-based equality.',
            example: 'public record User(string Username, string Email);'
        },
        'enum': {
            signature: 'keyword enum',
            desc: 'Declares an enumeration, a distinct value type that consists of a set of named constants.',
            example: 'public enum Status { Pending, Active, Completed }'
        },
        'namespace': {
            signature: 'keyword namespace',
            desc: 'Declares a scope that contains a set of related objects. Helps in organizing code and avoiding naming conflicts.',
            example: 'namespace MyApp.Services;\npublic class MyService { }'
        },
        'using': {
            signature: 'keyword using',
            desc: 'Allows the use of types defined in a namespace without specifying the full path, or defines a scope at the end of which a disposable object is disposed.',
            example: 'using System.IO;\n// OR\nusing var stream = new FileStream(path, FileMode.Open);'
        },
        'var': {
            signature: 'type var',
            desc: 'Declares an implicitly typed local variable. The compiler infers the type of the variable from its initialization expression.',
            example: 'var name = "John"; // inferred as string'
        },
        'public': {
            signature: 'modifier public',
            desc: 'Access modifier that makes the type or member accessible from any other code in the same assembly or another assembly that references it.',
            example: 'public void Start() { }'
        },
        'private': {
            signature: 'modifier private',
            desc: 'Access modifier that limits accessibility to within the containing class or struct.',
            example: 'private string _secretKey;'
        },
        'protected': {
            signature: 'modifier protected',
            desc: 'Access modifier that makes a member accessible within its class and by derived class instances.',
            example: 'protected void Initialize() { }'
        },
        'internal': {
            signature: 'modifier internal',
            desc: 'Access modifier that makes a type or member accessible only within files in the same assembly.',
            example: 'internal class InternalHelper { }'
        },
        'readonly': {
            signature: 'modifier readonly',
            desc: 'Indicates that assignment to the field can only occur as part of the declaration or in a constructor of the same class.',
            example: 'private readonly HttpClient _client = new();'
        },
        'static': {
            signature: 'modifier static',
            desc: 'Declares a member that belongs to the type itself rather than to a specific instance.',
            example: 'public static double CalculateArea(double radius) => Math.PI * radius * radius;'
        },
        'virtual': {
            signature: 'modifier virtual',
            desc: 'Allows a method, property, indexer, or event declaration to be overridden in a derived class.',
            example: 'public virtual void Render() { }'
        },
        'override': {
            signature: 'modifier override',
            desc: 'Required to extend or modify the abstract or virtual implementation of an inherited method, property, indexer, or event.',
            example: 'public override void Render() { Console.WriteLine("Rendering..."); }'
        },
        
        // Common Types
        'Console': {
            signature: 'class System.Console',
            desc: 'Represents the standard input, output, and error streams for console applications. Used for writing logs or reading user input offline.',
            example: 'Console.WriteLine("Hello offline .NET Developer!");'
        },
        'String': {
            signature: 'class System.String',
            desc: 'Represents text as a sequence of UTF-16 code units.',
            example: 'string greeting = "Hello, World!";'
        },
        'List': {
            signature: 'class System.Collections.Generic.List<T>',
            desc: 'Represents a strongly typed list of objects that can be accessed by index. Provides methods to search, sort, and manipulate lists.',
            example: 'var names = new List<string> { "Alice", "Bob" };'
        },
        'Dictionary': {
            signature: 'class System.Collections.Generic.Dictionary<TKey, TValue>',
            desc: 'Represents a collection of keys and values, organized for fast lookups based on keys.',
            example: 'var map = new Dictionary<string, int> { { "one", 1 } };'
        },
        'Task': {
            signature: 'class System.Threading.Tasks.Task',
            desc: 'Represents a single asynchronous operation that does not return a value. The building block of async programming in .NET.',
            example: 'await Task.Delay(1000);'
        },
        'HttpClient': {
            signature: 'class System.Net.Http.HttpClient',
            desc: 'Provides a class for sending HTTP requests and receiving HTTP responses from a resource identified by a URI.',
            example: 'using var client = new HttpClient();\nvar response = await client.GetAsync("https://api.github.com");'
        },
        'JsonSerializer': {
            signature: 'class System.Text.Json.JsonSerializer',
            desc: 'Provides high-performance, low-allocating functionality to serialize objects to JSON text and deserialize JSON text to objects.',
            example: 'string json = JsonSerializer.Serialize(myObject);\nvar obj = JsonSerializer.Deserialize<MyClass>(json);'
        },
        'StringBuilder': {
            signature: 'class System.Text.StringBuilder',
            desc: 'Represents a mutable string of characters. Highly efficient when modifying strings or performing multiple concatenations.',
            example: 'var sb = new StringBuilder();\nsb.Append("Line 1").AppendLine().Append("Line 2");'
        },

        // Attributes
        'Serializable': {
            signature: 'attribute [Serializable]',
            desc: 'Indicates that a class or struct can be serialized. Allows object state to be saved or transmitted.',
            example: '[Serializable]\npublic class UserData { }'
        },
        'Obsolete': {
            signature: 'attribute [Obsolete]',
            desc: 'Marks a program element as no longer in use. Emits compiler warnings or errors when the element is referenced.',
            example: '[Obsolete("Use NewMethod instead.")]\npublic void OldMethod() { }'
        },
        'HttpGet': {
            signature: 'attribute [HttpGet]',
            desc: 'Identifies an action method in an ASP.NET Core MVC controller that supports the HTTP GET request method.',
            example: '[HttpGet("{id}")]\npublic IActionResult GetItem(int id) => Ok();'
        },
        'Route': {
            signature: 'attribute [Route]',
            desc: 'Specifies attribute routing for a controller or action method in ASP.NET Core.',
            example: '[Route("api/[controller]")]\npublic class UsersController : ControllerBase { }'
        }
    };

    public provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.Hover> {
        const range = document.getWordRangeAtPosition(position);
        if (!range) {
            return null;
        }

        const word = document.getText(range);
        const data = this.hoverDb[word];

        if (!data) {
            return null;
        }

        const markdown = new vscode.MarkdownString();
        markdown.appendCodeblock(data.signature, 'csharp');
        markdown.appendMarkdown(`\n${data.desc}\n`);
        
        if (data.example) {
            markdown.appendMarkdown('\n**Example:**\n');
            markdown.appendCodeblock(data.example, 'csharp');
        }

        return new vscode.Hover(markdown, range);
    }
}
