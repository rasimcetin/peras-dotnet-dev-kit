# Changelog

All notable changes to the "Peras .NET Dev Kit" extension will be documented in this file.

## [1.0.2] - 2026-06-12

### Fixed
- Fixed command name typo for Solution Explorer refresh (`peras.refreshSolutionExplorer` -> `peras.solutionExplorer.refresh`).
- Registered missing commands: `peras.solutionExplorer.addProject`, `peras.solutionExplorer.removeProject`, and `peras.test.debug`.
- Improved the `peras.openSolution` command to open the containing folder of the selected solution or project in VS Code if it's not already open.

## [1.0.1] - 2026-06-12

### Fixed
- Minor bug fixes and compatibility updates.

## [1.0.0] - 2026-06-12

### Added
- **Solution Explorer**: Visual Studio-style tree view with .sln/.csproj parsing
- **Project Manager**: Create projects from templates (Console, Web API, Blazor, MAUI, WPF)
- **NuGet Package Manager**: Offline-capable package browsing and management with beautiful UI
- **Build System**: dotnet build/run/test/clean/publish integration with problem matcher
- **Hot Reload**: dotnet watch integration with status bar indicator
- **Debug Support**: Auto-generated launch configurations for all project types
- **Test Explorer**: xUnit, NUnit, MSTest discovery and execution
- **IntelliSense**: C# keyword and .NET type completions
- **Code Analysis**: Offline analyzer for naming conventions, unused usings, etc.
- **Code Actions**: Quick fixes for common issues
- **Document Symbols**: Outline view with class/method/property discovery
- **Go to Definition**: Navigate to symbol declarations
- **100+ Snippets**: Comprehensive C# snippet library
- **Status Bar**: SDK version, build configuration, target framework, hot reload status
- **Welcome View**: Getting started experience for new users
- Support for .NET 8, .NET 9, and .NET 10
