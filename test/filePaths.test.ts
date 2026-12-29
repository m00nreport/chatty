import { describe, it, expect } from 'vitest';
import {
  carriesFiles,
  displayPath,
  droppedPaths,
  fileUriToPath,
  forNotification,
  looksLikePath,
  parseUriList,
  pathsAsText,
  resourcePaths,
  shortPath,
  splitPathToken,
  withoutBidiControls,
} from '../src/filePaths';
import { withUnseenShown } from '../src/unseen';

describe('a command somebody is about to approve', () => {
  it('writes out what draws nothing', () => {
    expect(withUnseenShown('a\u202Eb\u200Bc\u3164d\uFE01e\u{E0041}f\u0007')).toBe('a<U+202E>b<U+200B>c<U+3164>d<U+FE01>e<U+E0041>f<U+0007>');
    expect(withUnseenShown('one\r\n\ttwo')).toBe('one\n\ttwo');
  });

  it.each([
    ['a heart', '\u2764\uFE0F'],
    ['two emoji joined', '\u{1F469}\u200D\u{1F4BB}'],
    ['the same with a skin tone', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}'],
    ['a keycap', '1\uFE0F\u20E3'],
    ['a Persian word', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'],
    ['a Hindi word', '\u0915\u094D\u200D\u0937'],
  ])('leaves %s as it is spelled', (_what, text) => {
    expect(withUnseenShown(`echo ${text}`)).toBe(`echo ${text}`);
  });

  it('writes out the same characters where they spell nothing', () => {
    expect(withUnseenShown('git\u200Dhub 1\uFE0F2 a\u200Cb')).toBe('git<U+200D>hub 1<U+FE0F>2 a<U+200C>b');
  });
});

// VS Code draws `[text](command:...)` in a notification as a link that runs the
// command, and on a Mac or Linux a file can be called exactly that.
describe('a name in a notification', () => {
  it('cannot be a link', () => {
    expect(forNotification('[details](command:workbench.action.quit).md put back.')).toBe(
      '[details] (command:workbench.action.quit).md put back.'
    );
    expect(forNotification('src/evil\u202Egpj.ts')).toBe('src/evilgpj.ts');
    expect(forNotification('src/app (1).ts')).toBe('src/app (1).ts');
  });
});

describe('parseUriList', () => {
  it('reads the CRLF-separated form a drag actually carries', () => {
    expect(parseUriList('file:///a.ts\r\nfile:///b.ts\r\n')).toEqual(['file:///a.ts', 'file:///b.ts']);
  });

  it('drops the comment lines the format allows', () => {
    expect(parseUriList('# a comment\r\nfile:///a.ts')).toEqual(['file:///a.ts']);
  });

  it('is empty for empty input rather than one empty entry', () => {
    expect(parseUriList('')).toEqual([]);
    expect(parseUriList('\r\n\r\n')).toEqual([]);
  });
});

describe('fileUriToPath', () => {
  it('strips the slash VS Code puts before a Windows drive', () => {
    expect(fileUriToPath('file:///c%3A/m00nsolutions/a.ts')).toBe('c:/m00nsolutions/a.ts');
  });

  it('keeps a POSIX path whole', () => {
    expect(fileUriToPath('file:///home/user/a.ts')).toBe('/home/user/a.ts');
  });

  it('decodes the escapes a space or a hash produces', () => {
    expect(fileUriToPath('file:///c%3A/my%20docs/a%23b.ts')).toBe('c:/my docs/a#b.ts');
  });

  it('keeps the host of a UNC path', () => {
    expect(fileUriToPath('file://server/share/a.ts')).toBe('//server/share/a.ts');
  });

  it('refuses anything that is not a file', () => {
    // A drag from a browser or a VS Code untitled buffer carries these, and
    // pasting "https://..." as if it were a path is worse than skipping it.
    expect(fileUriToPath('https://example.com/a.ts')).toBeUndefined();
    expect(fileUriToPath('untitled:Untitled-1')).toBeUndefined();
    expect(fileUriToPath('vscode-remote://ssh/a.ts')).toBeUndefined();
    expect(fileUriToPath('')).toBeUndefined();
  });

  it('survives a malformed escape instead of throwing', () => {
    expect(fileUriToPath('file:///c%3A/a%ZZ.ts')).toBeUndefined();
  });
});

describe('displayPath', () => {
  it('is relative to the workspace when the file is inside it', () => {
    expect(displayPath('c:/m00nsolutions/src/a.ts', 'c:/m00nsolutions')).toBe('src/a.ts');
  });

  it('ignores drive-letter case, which the two sources disagree on', () => {
    // VS Code reports C:\ and a drop reports c:/ in the same window.
    expect(displayPath('c:/m00nsolutions/src/a.ts', 'C:\\m00nsolutions')).toBe('src/a.ts');
  });

  it('stays absolute for a file outside the workspace', () => {
    expect(displayPath('d:/elsewhere/a.ts', 'c:/m00nsolutions')).toBe('d:/elsewhere/a.ts');
  });

  it('does not mistake a sibling folder for the workspace', () => {
    // Without the trailing separator, c:/m00n matches c:/m00nsolutions and the
    // path is silently cut in the middle of a folder name.
    expect(displayPath('c:/m00nsolutions/a.ts', 'c:/m00n')).toBe('c:/m00nsolutions/a.ts');
  });

  it('tolerates a workspace root with a trailing slash', () => {
    expect(displayPath('c:/m00nsolutions/a.ts', 'c:/m00nsolutions/')).toBe('a.ts');
  });

  it('turns backslashes into forward slashes even with no workspace', () => {
    expect(displayPath('c:\\m00nsolutions\\a.ts')).toBe('c:/m00nsolutions/a.ts');
  });
});

describe('shortPath', () => {
  it('leaves a path with three folders or fewer whole', () => {
    expect(shortPath('webview-ui/src/components/FileEdit.tsx')).toBe('webview-ui/src/components/FileEdit.tsx');
    expect(shortPath('README.md')).toBe('README.md');
  });

  it('keeps the file and the three folders above it', () => {
    expect(shortPath('/Users/me/projects/app/docs/designs/README.md')).toBe('…/app/docs/designs/README.md');
    expect(shortPath('C:/work/repo/src/panel/rows/Edit.tsx')).toBe('…/src/panel/rows/Edit.tsx');
  });

  it('never trades only a root or a drive letter for the marker', () => {
    // Both cost as much as the marker does, so the cut would hide nothing.
    expect(shortPath('/a/b/c/d.ts')).toBe('/a/b/c/d.ts');
    expect(shortPath('C:/a/b/c/d.ts')).toBe('C:/a/b/c/d.ts');
  });

  it('drops bidi controls, which could make the row name another file', () => {
    expect(shortPath('src/evil\u202Egpj.ts')).toBe('src/evilgpj.ts');
    expect(shortPath('a/\u2066b\u2069/c.ts')).toBe('a/b/c.ts');
  });

  it('cleans a hover or a label the same way', () => {
    expect(withoutBidiControls('C:/a/evil\u202Egpj.ts')).toBe('C:/a/evilgpj.ts');
    expect(withoutBidiControls('plain')).toBe('plain');
  });

  it('keeps a UNC host, and never trades only ~, . or .. for the marker', () => {
    expect(shortPath('//nas/share/a/b/c/d.ts')).toBe('//nas/…/a/b/c/d.ts');
    expect(shortPath('../../a/b/c.ts')).toBe('../../a/b/c.ts');
    expect(shortPath('~/a/b/c/d.ts')).toBe('~/a/b/c/d.ts');
  });

  it('takes the depth it is given', () => {
    expect(shortPath('a/b/c/d.ts', 1)).toBe('…/c/d.ts');
  });
});

describe('pathsAsText', () => {
  it('separates several paths with a space', () => {
    expect(pathsAsText(['a.ts', 'b.ts'])).toBe('a.ts b.ts');
  });

  it('quotes a path with a space so it stays one path', () => {
    expect(pathsAsText(['my docs/a.ts', 'b.ts'])).toBe('"my docs/a.ts" b.ts');
  });

  it('is empty for no paths', () => {
    expect(pathsAsText([])).toBe('');
  });
});

describe('droppedPaths', () => {
  it('turns a real multi-file drop into workspace-relative paths', () => {
    expect(
      droppedPaths(
        'file:///c%3A/m00nsolutions/src/a.ts\r\nfile:///c%3A/m00nsolutions/src/b.ts',
        'c:/m00nsolutions'
      )
    ).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('skips the non-file entries and keeps the rest', () => {
    expect(
      droppedPaths('https://example.com\r\nfile:///c%3A/m00nsolutions/a.ts', 'c:/m00nsolutions')
    ).toEqual(['a.ts']);
  });

  it('is empty when nothing in the drop was a file', () => {
    expect(droppedPaths('https://example.com')).toEqual([]);
  });
});

describe('the VS Code tree drag, which is not a uri-list', () => {
  // `resourceurls` is a JSON array of URI strings, and it is what the explorer
  // tree puts on a drag (`DataTransfers.RESOURCES` in VS Code's source).
  const json = (uris: unknown[]) => JSON.stringify(uris);

  it('reads the paths out of the array', () => {
    expect(resourcePaths(json(['file:///c%3A/work/a.ts', 'file:///c%3A/work/b.ts']))).toEqual([
      'c:/work/a.ts',
      'c:/work/b.ts',
    ]);
  });

  it('shortens them against the workspace, like every other path', () => {
    expect(resourcePaths(json(['file:///c%3A/work/src/a.ts']), 'c:/work')).toEqual(['src/a.ts']);
  });

  it('decodes a name that had to be escaped', () => {
    expect(resourcePaths(json(['file:///c%3A/work/%D0%BE%D1%82%D1%87%D1%91%D1%82.pdf']))).toEqual([
      'c:/work/отчёт.pdf',
    ]);
  });

  it('keeps what it can when the array holds other things too', () => {
    expect(resourcePaths(json(['https://example.com', 42, null, 'file:///tmp/a.ts']))).toEqual([
      '/tmp/a.ts',
    ]);
  });

  it('says nothing rather than failing the drop, whatever it was handed', () => {
    // The other formats on the same drag are still readable, so a source that
    // puts something unexpected under this name must not take them down.
    expect(resourcePaths('')).toEqual([]);
    expect(resourcePaths('   ')).toEqual([]);
    expect(resourcePaths('not json at all')).toEqual([]);
    expect(resourcePaths('{"not":"an array"}')).toEqual([]);
    expect(resourcePaths('[')).toEqual([]);
    expect(resourcePaths('null')).toEqual([]);
  });

  it('is empty when the array holds no files', () => {
    expect(resourcePaths(json(['https://example.com', 'untitled:Untitled-1']))).toEqual([]);
  });
});

describe('whether a drag is offering anything', () => {
  it('takes the name each source uses, because they do not agree', () => {
    // OS explorers say Files, the VS Code tree says resourceurls or
    // codeeditors, and text/uri-list turns up from both.
    for (const type of ['Files', 'text/uri-list', 'resourceurls', 'codeeditors']) {
      expect(carriesFiles([type])).toBe(true);
    }
  });

  it('ignores a drag that is only text', () => {
    // Dragging a selection out of the editor is an ordinary drop and has to
    // pass through untouched.
    expect(carriesFiles(['text/plain'])).toBe(false);
    expect(carriesFiles(['text/plain', 'text/html'])).toBe(false);
    expect(carriesFiles([])).toBe(false);
  });

  it('is true when one of several names matches', () => {
    expect(carriesFiles(['text/plain', 'Files'])).toBe(true);
  });
});

describe('looksLikePath', () => {
  it('accepts a relative path, forward or backward slashes', () => {
    expect(looksLikePath('src/App.tsx')).toEqual({ path: 'src/App.tsx' });
    const backslashPath = ['src', 'App.tsx'].join('\\');
    expect(looksLikePath(backslashPath)).toEqual({ path: backslashPath });
  });

  it('accepts a Windows absolute path', () => {
    const winPath = ['C:', 'm00nsolutions', 'CLAUDE.md'].join('\\');
    expect(looksLikePath(winPath)).toEqual({ path: winPath });
  });

  it('accepts a POSIX absolute path', () => {
    expect(looksLikePath('/etc/hosts')).toEqual({ path: '/etc/hosts' });
  });

  it('reads off this project\'s own file_path:line_number convention', () => {
    expect(looksLikePath('src/App.tsx:412')).toEqual({ path: 'src/App.tsx', line: 412 });
    expect(looksLikePath('webview-ui/src/main.css:2591:3')).toEqual({
      path: 'webview-ui/src/main.css',
      line: 2591,
    });
  });

  it('accepts a bare filename with a known code extension', () => {
    expect(looksLikePath('README.md')).toEqual({ path: 'README.md' });
    expect(looksLikePath('package.json')).toEqual({ path: 'package.json' });
  });

  it('accepts the well-known extensionless names', () => {
    expect(looksLikePath('Dockerfile')).toEqual({ path: 'Dockerfile' });
    expect(looksLikePath('.gitignore')).toEqual({ path: '.gitignore' });
  });

  it('rejects the false positive the feature was written against', () => {
    expect(looksLikePath('foo.bar')).toBeUndefined();
  });

  it('rejects prose that merely contains a dot', () => {
    expect(looksLikePath('e.g.')).toBeUndefined();
    expect(looksLikePath('etc.')).toBeUndefined();
    expect(looksLikePath('Node.js')).toBeUndefined();
  });

  it('rejects a version number or IP-shaped token', () => {
    expect(looksLikePath('1.2.3')).toBeUndefined();
    expect(looksLikePath('127.0.0.1')).toBeUndefined();
  });

  it('rejects a bare domain', () => {
    expect(looksLikePath('example.com')).toBeUndefined();
    expect(looksLikePath('npmjs.org')).toBeUndefined();
  });

  it('rejects a URL - a link, not a file, and already handled as one', () => {
    expect(looksLikePath('https://example.com/a/b.ts')).toBeUndefined();
    expect(looksLikePath('http://example.com')).toBeUndefined();
  });

  it('rejects a glob - nothing to open, there is no one file', () => {
    expect(looksLikePath('src/**/*.ts')).toBeUndefined();
    expect(looksLikePath('*.md')).toBeUndefined();
  });

  it('rejects whitespace, empty text, and text with embedded whitespace', () => {
    expect(looksLikePath('')).toBeUndefined();
    expect(looksLikePath('   ')).toBeUndefined();
    expect(looksLikePath('see src/App.tsx')).toBeUndefined();
  });

  it('rejects an ordinary code identifier with no separator or known extension', () => {
    expect(looksLikePath('useState')).toBeUndefined();
    expect(looksLikePath('npm run build')).toBeUndefined();
    expect(looksLikePath('a.b')).toBeUndefined();
  });

  it('is not fooled by surrounding punctuation a sentence would leave attached', () => {
    // The code span's own content never carries this - Markdown gives the
    // renderer exactly what was between the backticks - but the detector is
    // reused verbatim on raw prose in a later slice, so it holds to the same
    // rule now rather than silently depending on Markdown having done it.
    expect(looksLikePath('src/App.tsx.')).toEqual({ path: 'src/App.tsx' });
    expect(looksLikePath('(src/App.tsx)')).toEqual({ path: 'src/App.tsx' });
  });

  it('rejects a lone drive letter or a path with no segment at all', () => {
    expect(looksLikePath('C:' + '\\')).toBeUndefined();
    expect(looksLikePath('/')).toBeUndefined();
    expect(looksLikePath('.')).toBeUndefined();
    expect(looksLikePath('..')).toBeUndefined();
  });
});

describe('looksLikePath - the slash is not always a path separator', () => {
  it('rejects the common either/or idioms English prose puts in code font', () => {
    for (const idiom of ['read/write', 'input/output', 'on/off', 'true/false', 'yes/no', 'and/or', 'he/she', 'his/her']) {
      expect(looksLikePath(idiom), idiom).toBeUndefined();
    }
  });

  it('still accepts a real two-segment path beside them', () => {
    expect(looksLikePath('src/components')).toEqual({ path: 'src/components' });
    expect(looksLikePath('app/models')).toEqual({ path: 'app/models' });
  });
});

describe('splitPathToken', () => {
  it('has nothing to split off a bare token', () => {
    expect(splitPathToken('src/foo.ts')).toEqual({ lead: '', core: 'src/foo.ts', trail: '' });
  });

  it('peels a wrapping pair off both sides', () => {
    expect(splitPathToken('(src/foo.ts)')).toEqual({ lead: '(', core: 'src/foo.ts', trail: ')' });
  });

  it('peels a leading quote and a trailing quote-then-comma', () => {
    expect(splitPathToken('"docs/bar.md",')).toEqual({
      lead: '"',
      core: 'docs/bar.md',
      trail: '",',
    });
  });

  it('peels a trailing full stop, the shape a sentence ends on', () => {
    expect(splitPathToken('docs/bar.md.')).toEqual({ lead: '', core: 'docs/bar.md', trail: '.' });
  });

  it('trims to nothing on a token that is only punctuation, without throwing', () => {
    expect(splitPathToken('()')).toEqual({ lead: '(', core: '', trail: ')' });
    expect(splitPathToken('.,')).toEqual({ lead: '', core: '', trail: '.,' });
  });

  it('agrees with what looksLikePath itself trims off a single token', () => {
    for (const token of ['(src/foo.ts)', '"docs/bar.md",', 'docs/bar.md.', 'Makefile,']) {
      const { core } = splitPathToken(token);
      expect(looksLikePath(core)).toEqual(looksLikePath(token));
    }
  });
});

/**
 * `fileUriToPath` and `looksLikePath` each used to hand-write their own
 * `[a-zA-Z]:`, in two shapes: the leading `/c:` a URI puts in front of a drive,
 * and a lone `c:` segment that names a volume rather than a file. They read one
 * definition now, so what is pinned here is the two ways sharing it could go
 * wrong - matching a prefix where only a whole segment counts, and matching two
 * letters where only one is a drive.
 */
describe('the Windows drive letter, at both places that ask about one', () => {
  it('strips the URI slash only when a single letter and a colon follow it', () => {
    expect(fileUriToPath('file:///c%3A/work/a.ts')).toBe('c:/work/a.ts');
    expect(fileUriToPath('file:///ab%3A/work/a.ts')).toBe('/ab:/work/a.ts');
    expect(fileUriToPath('file:///%3A/work/a.ts')).toBe('/:/work/a.ts');
  });

  it('rejects a segment that is only a drive, and keeps one that merely starts with it', () => {
    expect(looksLikePath('C:' + '/')).toBeUndefined();
    expect(looksLikePath('c:foo' + '/')).toEqual({ path: 'c:foo/' });
  });

  it('still accepts a drive-rooted path with a real segment after it', () => {
    expect(looksLikePath('C:/work/a.ts')).toEqual({ path: 'C:/work/a.ts' });
  });
});
