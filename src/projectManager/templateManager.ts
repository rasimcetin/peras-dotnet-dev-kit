import * as vscode from 'vscode';

export interface ProjectTemplate {
    label: string;
    description: string;
    detail: string;
    template: string;
    icon: string;
    defaultFramework: string;
    supportsFrameworkSelection: boolean;
}

export class TemplateManager {
    public getProjectTemplates(): ProjectTemplate[] {
        return [
            {
                label: 'Console App',
                description: '.NET Console Application',
                detail: 'A project for creating a command-line application that can run on Windows, Linux, and macOS.',
                template: 'console',
                icon: 'terminal',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'Class Library',
                description: '.NET Class Library',
                detail: 'A project for creating a class library (.dll) that can be referenced by other projects.',
                template: 'classlib',
                icon: 'library',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'Web API',
                description: 'ASP.NET Core Web API',
                detail: 'A project template for creating an ASP.NET Core RESTful HTTP service.',
                template: 'webapi',
                icon: 'globe',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'Blazor Web App',
                description: 'ASP.NET Core Blazor Web App',
                detail: 'A project template for creating a Blazor web application with server-side and client-side rendering.',
                template: 'blazor',
                icon: 'flame',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'WPF Application',
                description: 'Windows Presentation Foundation Application',
                detail: 'A project template for creating a .NET Windows Presentation Foundation (WPF) desktop application.',
                template: 'wpf',
                icon: 'window',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'Windows Forms App',
                description: 'Windows Forms Application',
                detail: 'A project template for creating a .NET Windows Forms desktop application.',
                template: 'winforms',
                icon: 'window',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: '.NET MAUI App',
                description: '.NET Multi-platform App UI',
                detail: 'A project template for creating a .NET MAUI application that runs on iOS, Android, macOS, and Windows.',
                template: 'maui',
                icon: 'device-mobile',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'xUnit Test Project',
                description: 'xUnit Test Project',
                detail: 'A project template containing xUnit.net unit tests that can run on Windows, Linux, and macOS.',
                template: 'xunit',
                icon: 'beaker',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'NUnit Test Project',
                description: 'NUnit Test Project',
                detail: 'A project template containing NUnit unit tests that can run on Windows, Linux, and macOS.',
                template: 'nunit',
                icon: 'beaker',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'MSTest Test Project',
                description: 'MSTest Test Project',
                detail: 'A project template containing MSTest unit tests that can run on Windows, Linux, and macOS.',
                template: 'mstest',
                icon: 'beaker',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            },
            {
                label: 'Worker Service',
                description: '.NET Worker Service',
                detail: 'A project template for creating a background service (e.g. windows service or linux daemon).',
                template: 'worker',
                icon: 'server-process',
                defaultFramework: 'net8.0',
                supportsFrameworkSelection: true
            }
        ];
    }

    public getFileTemplate(type: string, name: string, namespace: string): string {
        switch (type.toLowerCase()) {
            case 'class':
                return `namespace ${namespace};

/// <summary>
/// Represents the <see cref="${name}"/> class.
/// </summary>
public class ${name}
{
    // Class members go here
}
`;
            case 'interface':
                return `namespace ${namespace};

/// <summary>
/// Defines the contract for <see cref="${name}"/>.
/// </summary>
public interface ${name}
{
    // Interface members go here
}
`;
            case 'record':
                return `namespace ${namespace};

/// <summary>
/// Represents the <see cref="${name}"/> record.
/// </summary>
public record ${name}(/* Parameters go here */);
`;
            case 'enum':
                return `namespace ${namespace};

/// <summary>
/// Specifies the values for <see cref="${name}"/>.
/// </summary>
public enum ${name}
{
    None = 0
}
`;
            case 'struct':
                return `namespace ${namespace};

/// <summary>
/// Represents the <see cref="${name}"/> structure.
/// </summary>
public readonly struct ${name}
{
    // Struct members go here
}
`;
            case 'controller':
                return `using Microsoft.AspNetCore.Mvc;

namespace ${namespace};

/// <summary>
/// Handles HTTP requests for <see cref="${name}"/>.
/// </summary>
[ApiController]
[Route("api/[controller]")]
public class ${name} : ControllerBase
{
    private readonly ILogger<${name}> _logger;

    public ${name}(ILogger<${name}> logger)
    {
        _logger = logger;
    }

    [HttpGet]
    public IActionResult Get()
    {
        return Ok("Hello from ${name}!");
    }
}
`;
            case 'razor':
                return `@page "/${name.toLowerCase()}"

<h3>${name}</h3>

@code {
    // Component logic goes here
}
`;
            case 'xaml':
                return `<UserControl x:Class="${namespace}.${name}"
             xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" 
             xmlns:d="http://schemas.microsoft.com/expression/blend/2008" 
             mc:Ignorable="d" 
             d:DesignHeight="450" d:DesignWidth="800">
    <Grid>
        <!-- UI elements go here -->
    </Grid>
</UserControl>
`;
            case 'xaml.cs':
                return `using System.Windows;
using System.Windows.Controls;

namespace ${namespace};

/// <summary>
/// Interaction logic for ${name}.xaml
/// </summary>
public partial class ${name} : UserControl
{
    public ${name}()
    {
        InitializeComponent();
    }
}
`;
            case 'xunit':
                return `using Xunit;

namespace ${namespace};

public class ${name}
{
    [Fact]
    public void Test1()
    {
        Assert.True(true);
    }
}
`;
            case 'nunit':
                return `using NUnit.Framework;

namespace ${namespace};

[TestFixture]
public class ${name}
{
    [SetUp]
    public void Setup()
    {
    }

    [Test]
    public void Test1()
    {
        Assert.Pass();
    }
}
`;
            case 'mstest':
                return `using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace ${namespace};

[TestClass]
public class ${name}
{
    [TestMethod]
    public void TestMethod1()
    {
        Assert.IsTrue(true);
    }
}
`;
            default:
                return `namespace ${namespace};

public class ${name}
{
}
`;
        }
    }
}
