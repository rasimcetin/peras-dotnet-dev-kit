import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { DotnetCli } from '../projectManager/dotnetCli';

export interface PublishProfile {
    name: string;
    path: string;
    targetFramework?: string;
    runtimeIdentifier?: string;
    publishDir?: string;
    publishProtocol?: string;
    configuration?: string;
}

export class PublishManager {
    private readonly cli: DotnetCli;
    private readonly outputChannel: vscode.OutputChannel;

    constructor(cli: DotnetCli, outputChannel?: vscode.OutputChannel) {
        this.cli = cli;
        this.outputChannel = outputChannel || vscode.window.createOutputChannel('Peras .NET Dev Kit');
    }

    public async getProfiles(projectPath: string): Promise<PublishProfile[]> {
        const cwd = path.dirname(projectPath);
        const profilesDir = path.join(cwd, 'Properties', 'PublishProfiles');
        
        if (!fs.existsSync(profilesDir)) {
            return [];
        }

        const files = fs.readdirSync(profilesDir).filter(f => f.endsWith('.pubxml'));
        const profiles: PublishProfile[] = [];

        for (const file of files) {
            const filePath = path.join(profilesDir, file);
            const content = fs.readFileSync(filePath, 'utf-8');
            
            const profile: PublishProfile = {
                name: path.basename(file, '.pubxml'),
                path: filePath
            };

            // Simple XML parsing (Regex)
            const tfMatch = content.match(/<TargetFramework>(.*?)<\/TargetFramework>/);
            if (tfMatch) profile.targetFramework = tfMatch[1];

            const ridMatch = content.match(/<RuntimeIdentifier>(.*?)<\/RuntimeIdentifier>/);
            if (ridMatch) profile.runtimeIdentifier = ridMatch[1];

            const pdMatch = content.match(/<PublishDir>(.*?)<\/PublishDir>/);
            if (pdMatch) profile.publishDir = pdMatch[1];

            const confMatch = content.match(/<LastUsedBuildConfiguration>(.*?)<\/LastUsedBuildConfiguration>/);
            if (confMatch) profile.configuration = confMatch[1];

            const protMatch = content.match(/<PublishProtocol>(.*?)<\/PublishProtocol>/);
            if (protMatch) profile.publishProtocol = protMatch[1];

            profiles.push(profile);
        }

        return profiles;
    }

    public async createFolderProfile(
        projectPath: string,
        profileName: string,
        targetFramework: string,
        configuration: string,
        runtimeIdentifier: string,
        publishDir: string
    ): Promise<void> {
        const cwd = path.dirname(projectPath);
        const profilesDir = path.join(cwd, 'Properties', 'PublishProfiles');

        if (!fs.existsSync(profilesDir)) {
            fs.mkdirSync(profilesDir, { recursive: true });
        }

        const pubxmlPath = path.join(profilesDir, `${profileName}.pubxml`);
        
        const content = `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <PropertyGroup>
    <WebPublishMethod>FileSystem</WebPublishMethod>
    <LastUsedBuildConfiguration>${configuration}</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <SiteUrlToLaunchAfterPublish />
    <LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <TargetFramework>${targetFramework}</TargetFramework>
    <RuntimeIdentifier>${runtimeIdentifier}</RuntimeIdentifier>
    <PublishDir>${publishDir}</PublishDir>
    <PublishUrl>${publishDir}</PublishUrl>
    <DeleteExistingFiles>false</DeleteExistingFiles>
    <PublishProtocol>FileSystem</PublishProtocol>
    <SelfContained>false</SelfContained>
  </PropertyGroup>
</Project>`;

        fs.writeFileSync(pubxmlPath, content, 'utf-8');
    }

    public async deleteProfile(profilePath: string): Promise<void> {
        if (fs.existsSync(profilePath)) {
            fs.unlinkSync(profilePath);
        }
    }

    public async publishWithProfile(projectPath: string, profileName: string): Promise<void> {
        const cwd = path.dirname(projectPath);
        this.outputChannel.appendLine(`Publishing project ${path.basename(projectPath)} with profile ${profileName}...`);
        
        return vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Publishing with ${profileName}...`,
            cancellable: false
        }, async () => {
            try {
                await this.cli.exec(['publish', projectPath, `-p:PublishProfile=${profileName}`], cwd);
                vscode.window.showInformationMessage(`Published successfully using profile: ${profileName}`);
            } catch (err: any) {
                this.outputChannel.appendLine(`Publish failed: ${err.message || err}`);
                vscode.window.showErrorMessage(`Publish failed: ${err.message || err}`);
            }
        });
    }
}
