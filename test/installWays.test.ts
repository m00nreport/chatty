import { describe, it, expect } from 'vitest';
import { installShell, installWays, missingClaudeMessage } from '../src/installWays';

const commands = (platform: NodeJS.Platform) => installWays(platform).map((way) => way.command);

describe('the ways to install Claude Code', () => {
  it('starts with the official installer on every system', () => {
    expect(commands('win32')[0]).toBe('irm https://claude.ai/install.ps1 | iex');
    expect(commands('darwin')[0]).toBe('curl -fsSL https://claude.ai/install.sh | bash');
    expect(commands('linux')[0]).toBe('curl -fsSL https://claude.ai/install.sh | bash');
  });

  it('offers the package managers whose copy the panel can find', () => {
    expect(commands('win32')).toContain('winget install Anthropic.ClaudeCode');
    expect(commands('darwin')).toContain('brew install --cask claude-code');
    expect(commands('linux').join()).not.toMatch(/brew|winget/);
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      expect(commands(platform).join()).toContain('npm install -g');
    }
  });

  it('offers no command that needs sudo', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      expect(commands(platform).join()).not.toContain('sudo');
    }
  });
});

describe('the shell the installer runs in', () => {
  it('is PowerShell by its full path on Windows, so no folder can supply another', () => {
    expect(installShell('win32', 'D:\\Windows')).toBe(
      'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    );
    expect(installShell('win32', undefined)).toContain('C:\\Windows\\System32');
  });

  it('is bash everywhere else, which is what the command pipes into', () => {
    expect(installShell('darwin', undefined)).toBe('bash');
    expect(installShell('linux', undefined)).toBe('bash');
  });
});

describe('the banner when Claude Code is missing', () => {
  it('names every way there is, the extension and the setting', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const message = missingClaudeMessage(platform);
      for (const command of commands(platform)) {
        expect(message).toContain(command);
      }
      expect(message).toContain("Anthropic's Claude Code extension");
      expect(message).toContain('claudeCodeCompanion.claudePath');
    }
  });
});
