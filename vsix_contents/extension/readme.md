# Peras .NET Dev Kit

<p align="center">
  <img src="https://github.com/peras/peras-dotnet-dev-kit/raw/HEAD/media/icon.png" alt="Peras .NET Dev Kit" width="128"/>
</p>

<p align="center">
  <strong>Offline-first C# development experience for Visual Studio Code</strong>
</p>

<p align="center">
  <em>Solution Explorer • NuGet Manager • Build/Debug/Test • IntelliSense • 100+ Snippets</em>
</p>

---

## ✨ Features

### 🗂️ Solution Explorer
Visual Studio-style Solution Explorer with full project hierarchy, drag & drop, and context menus.
- Parse `.sln` and `.csproj` files automatically
- Navigate projects, files, dependencies, and references
- Right-click context menus for build, run, add file, manage packages

### 📦 NuGet Package Manager
Beautiful offline-capable NuGet package manager with a modern UI.
- Browse packages from your local cache
- Install, remove, and update packages
- View package details, versions, and dependencies

### 🔨 Build & Run
Integrated build system with hot reload support.
- Build, Run, Test, Clean, Publish commands
- `dotnet watch` hot reload integration
- Problem matcher for build errors/warnings
- Status bar with build status, SDK version, and configuration

### 🐛 Debugging
Full debugging support for .NET applications.
- Auto-generate `launch.json` configurations
- Support for Console, Web API, Blazor, WPF, and MAUI projects
- Attach to running processes

### 🧪 Test Explorer
Integrated test discovery and execution.
- Support for xUnit, NUnit, and MSTest
- Run, debug, and filter tests
- View test results inline

### 💡 IntelliSense & Code Analysis
Offline code intelligence and analysis.
- C# keyword completions and common .NET types
- Document symbols and outline view
- Go to Definition and Find References
- Offline code analyzer (naming conventions, unused usings, etc.)
- Quick fixes and code actions

### 📝 100+ Snippets
Comprehensive C# snippet library.
- Classes, records, structs, enums
- LINQ queries and patterns
- async/await patterns
- Entity Framework, Blazor, MAUI, WPF
- xUnit, NUnit, MSTest test templates
- Design patterns (Singleton, Builder, Repository, etc.)

---

## 📋 Requirements

- **Visual Studio Code** 1.85.0 or later
- **.NET SDK** 8.0, 9.0, or 10.0 installed
- No internet connection required! 🎉

## 🚀 Getting Started

1. Install the extension
2. Open a folder containing a `.sln` or `.csproj` file
3. The Solution Explorer will automatically detect and load your project
4. Or use `Ctrl+Shift+N` to create a new .NET project

## ⌨️ Keyboard Shortcuts

| Shortcut | Command |
|----------|---------|
| `Ctrl+Shift+B` | Build Project |
| `Ctrl+F5` | Run without Debugging |
| `Ctrl+Shift+F5` | Run with Hot Reload |
| `Ctrl+Shift+N` | New Project |
| `Ctrl+Shift+G` | Open NuGet Manager |

## 🎯 Supported Project Types

- Console Application
- ASP.NET Core Web API
- Blazor Web App
- .NET MAUI
- WPF Application
- Class Library
- xUnit/NUnit/MSTest Test Projects
- Worker Service

## 🔧 Configuration

```json
{
  "peras.dotnetPath": "dotnet",
  "peras.defaultConfiguration": "Debug",
  "peras.buildOnSave": false,
  "peras.diagnosticsOnSave": true,
  "peras.formatOnSave": false,
  "peras.hotReload.enabled": true,
  "peras.nuget.localFeedPaths": [],
  "peras.targetFrameworks": ["net8.0", "net9.0", "net10.0"]
}
```

## 📄 License

MIT License — Free for personal, community, and commercial use.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

---

<p align="center">
  Made with ❤️ by Peras
</p>
