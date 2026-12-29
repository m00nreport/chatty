import { describe, it, expect } from 'vitest';
import { callLabel, draftLabel } from '../webview-ui/src/session/callLabel';

describe('callLabel', () => {
  it('says the work and not the tool', () => {
    expect(callLabel(['Bash'])).toBe('Running a command');
    expect(callLabel(['Grep'])).toBe('Searching files');
    // The two of Code Mode, which said "Running REPL" and "Running Poll".
    expect(callLabel(['REPL'])).toBe('Running code');
    expect(callLabel(['Poll'])).toBe('Waiting for a script');
  });

  it('names the server of an MCP tool, since the line beside it names the tool', () => {
    expect(callLabel(['playwright: browser take screenshot'])).toBe('Using playwright');
  });

  it('still says something about a tool nobody has named', () => {
    expect(callLabel(['CronList'])).toBe('Running CronList');
  });

  it('counts several, by what they do when they all do one thing', () => {
    expect(callLabel(['Read', 'Read'])).toBe('Reading 2 files');
    expect(callLabel(['Bash', 'PowerShell'])).toBe('Running 2 commands');
    expect(callLabel(['Grep', 'Glob'])).toBe('Searching files');
    expect(callLabel(['Read', 'Bash', 'Grep'])).toBe('Running 3 tools');
  });
});

describe('draftLabel', () => {
  it('does not claim a call is running while it is being written', () => {
    expect(draftLabel('Bash', 'Bash')).toBe('Writing a command');
    expect(draftLabel('Grep', 'Grep')).toBe('Preparing Grep');
  });
});
