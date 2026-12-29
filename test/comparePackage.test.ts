import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
// @ts-expect-error - a plain script, with no types of its own
import { differences, filesIn } from '../scripts/compare-package.mjs';

/** A zip as vsce writes one: some files packed, some as they are. */
function zipOf(files: Record<string, string>, called: (name: string) => string = (name) => name, unlisted?: string): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  Object.entries(files).forEach(([name, text], order) => {
    const packed = order % 2 === 0;
    const data = packed ? deflateRawSync(Buffer.from(text)) : Buffer.from(text);
    const local = Buffer.alloc(30);
    local.write('PK\u0003\u0004', 0, 'latin1');
    local.writeUInt16LE(packed ? 8 : 0, 8);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.write('PK\u0001\u0002', 0, 'latin1');
    central.writeUInt16LE(packed ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(Buffer.byteLength(text), 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(called(name)), data);
    if (name !== unlisted) {
      index.push(central, Buffer.from(name));
    }
    at += 30 + name.length + data.length;
  });
  const end = Buffer.alloc(22);
  end.write('PK\u0005\u0006', 0, 'latin1');
  end.writeUInt16LE(Object.keys(files).length - (unlisted ? 1 : 0), 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...index, end]);
}

const PACKAGE = { 'extension/dist/extension.js': 'run();\n', 'extension/readme.md': '# Chatty\n', 'extension/package.json': '{}\n' };
const against = (published: Record<string, string>) => differences(filesIn(zipOf(PACKAGE)), filesIn(zipOf(published)));

describe('comparing a package with the source', () => {
  it('reads the files of a zip', () => {
    const files: Map<string, Buffer> = filesIn(zipOf(PACKAGE));
    expect(Object.fromEntries([...files].map(([name, bytes]) => [name, bytes.toString()]))).toEqual(PACKAGE);
    expect(() => filesIn(Buffer.from('nothing'))).toThrow('not a VSIX');
  });

  it('refuses a zip that another program could read as other files', () => {
    const zip = zipOf(PACKAGE);
    expect(() => filesIn(Buffer.concat([zip, zipOf({ 'extension/other.js': 'x' })])), 'two zips in one').toThrow('not a VSIX');
    expect(() => filesIn(zipOf(PACKAGE, undefined, 'extension/readme.md')), 'a file the index leaves out').toThrow('something stands between');
    expect(() => filesIn(Buffer.concat([zip, Buffer.from('more')])), 'something after the end').toThrow('not at the end');
    expect(() => filesIn(Buffer.concat([Buffer.from('MZ'), zip])), 'something before the start').toThrow('not a VSIX');
    expect(() => filesIn(zipOf(PACKAGE, (name) => name.replace('readme', 'reader')))).toThrow('called something else');
    expect(() => filesIn(zipOf({ 'extension/a.js': '1', 'extension/A.js': '2' }))).toThrow('twice');
  });

  it('finds one byte changed in a program, its line endings included', () => {
    expect(against(PACKAGE)).toEqual([]);
    expect(against({ ...PACKAGE, 'extension/dist/extension.js': 'run() ;\n' })).toEqual(['extension/dist/extension.js is not the same']);
    expect(against({ ...PACKAGE, 'extension/dist/extension.js': 'run();\r\n' })).toEqual(['extension/dist/extension.js is not the same']);
  });

  it('reads a text without its line endings, and nothing else', () => {
    expect(against({ ...PACKAGE, 'extension/readme.md': '# Chatty\r\n' })).toEqual([]);
    expect(against({ ...PACKAGE, 'extension/readme.md': '# Chatty!\n' })).toEqual(['extension/readme.md is not the same']);
  });

  it('names a file that only one of the two has', () => {
    const { 'extension/readme.md': readme, ...rest } = PACKAGE;
    expect(readme).toBeTruthy();
    expect(against(rest)).toEqual(["extension/readme.md is in the source's package only"]);
    expect(against({ ...PACKAGE, 'extension/more.js': 'x' })).toEqual(['extension/more.js is in the published package only']);
  });
});
