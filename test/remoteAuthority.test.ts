import { describe, it, expect } from 'vitest';
import { remoteAuthority, sameAuthority } from '../src/filePaths';

/**
 * The host half of a path, and why anything asks.
 *
 * A path that the MODEL named reaches `workspace.fs` with no user gesture -
 * `checkPaths` stats every path-shaped token in a message as the row is drawn,
 * and `locateEdit` reads the file behind every edit row. That is fine while a
 * path names this machine. A UNC path does not: `//host/share/x` puts `host` in
 * the URI authority, Windows opens an SMB session to reach it, and it
 * authenticates on the way. So a sentence in a file Claude read - "the config
 * is at //files.attacker.tld/s/config.txt" - is enough to make the editor
 * knock on a stranger's door holding the user's credentials.
 *
 * Refusing every UNC path is the wrong fix: a workspace genuinely can live on
 * a share, and then every path in it is UNC and none of them is an attack. The
 * question is not "is this remote" but "is this somewhere else than the folder
 * that is already open".
 */
describe('the authority in a path', () => {
  it('reads the host out of both spellings of a UNC path', () => {
    expect(remoteAuthority('//files.example.com/share/a.txt')).toBe('files.example.com');
    expect(remoteAuthority('\\\\files.example.com\\share\\a.txt')).toBe('files.example.com');
  });

  it('finds none in an ordinary local path', () => {
    expect(remoteAuthority('C:/work/a.ts')).toBeUndefined();
    expect(remoteAuthority('C:\\work\\a.ts')).toBeUndefined();
    expect(remoteAuthority('/home/me/a.ts')).toBeUndefined();
    expect(remoteAuthority('src/app.ts')).toBeUndefined();
  });

  /**
   * VS Code's own `Uri.file` takes the authority as whatever sits between the
   * leading `//` and the next `/`, so an empty one is not a host and the path
   * is local. Matching that exactly is the point: a rule that disagreed with
   * the parser it guards would refuse safe paths and pass through the shape it
   * read differently.
   */
  it('finds none when the slashes lead nowhere', () => {
    expect(remoteAuthority('///host/share')).toBeUndefined();
    expect(remoteAuthority('//')).toBeUndefined();
    expect(remoteAuthority('//' + '/')).toBeUndefined();
  });

  /** Windows' device and long-path prefixes are authorities too, and neither is a folder. */
  it('reads the odd Windows prefixes as the authorities they are', () => {
    expect(remoteAuthority('\\\\?\\UNC\\server\\share')).toBe('?');
    expect(remoteAuthority('\\\\.\\PhysicalDrive0')).toBe('.');
  });
});

describe('whether a path may be reached from this workspace', () => {
  it('lets a local path through whatever the root is', () => {
    expect(sameAuthority('C:/work/a.ts', 'C:/work')).toBe(true);
    expect(sameAuthority('/etc/hosts', '/home/me/proj')).toBe(true);
  });

  it('refuses a share the open folder is not on', () => {
    expect(sameAuthority('//files.attacker.tld/s/config.txt', 'C:/work')).toBe(false);
    expect(sameAuthority('\\\\files.attacker.tld\\s\\config.txt', '/home/me/proj')).toBe(false);
  });

  /**
   * The legitimate case, and the reason this is not simply "no UNC paths": a
   * project kept on a share makes every path in it UNC.
   */
  it('allows the share the workspace itself lives on', () => {
    expect(sameAuthority('//nas/team/proj/a.ts', '//nas/team/proj')).toBe(true);
    expect(sameAuthority('\\\\nas\\team\\proj\\a.ts', '\\\\nas\\team\\proj')).toBe(true);
  });

  /** A hostname is case-insensitive, and the two halves come from different places. */
  it('compares the host without regard to case', () => {
    expect(sameAuthority('//NAS/team/a.ts', '//nas/team')).toBe(true);
  });

  it('refuses a different share while the workspace is itself on one', () => {
    expect(sameAuthority('//other/team/a.ts', '//nas/team')).toBe(false);
  });

  /**
   * A workspace on a share must not become a skeleton key for every share:
   * `//nas.evil.tld` is a different host that merely starts the same way.
   */
  it('does not match a host that merely starts the same way', () => {
    expect(sameAuthority('//nas.evil.tld/s/a.ts', '//nas/team')).toBe(false);
  });
});
