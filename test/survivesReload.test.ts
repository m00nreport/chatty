import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { INVENTED_STATE } from '../src/survivesReload';

/**
 * The guard for the one defect this panel keeps shipping: something the panel
 * decided for itself, in a place a reload cannot reach.
 *
 * It shipped twice on 2026-08-28, hours apart, the second written by someone
 * who had just fixed the first - a workflow's agent rows, then a dismissed
 * plan. Both were correct for the whole life of the window and only lied after
 * the tab was reopened, which is the one moment nobody tests.
 *
 * So this asserts that every invented frame and every stored key is NAMED in
 * `src/survivesReload.ts`, where the entry has to answer the reload question
 * out loud and say why that answer is right.
 *
 * **What it cannot do**, stated here so nobody trusts it further than it goes:
 * it catches a new thing being invented without the question being asked. It
 * cannot catch a decision that is neither a `companion_*` frame nor a stored
 * key - the dismissed plan started life as exactly that - and it cannot tell a
 * good `why` from a bad one. It buys the question, not the answer.
 */
const root = path.join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const SOURCE = [
  ...sourceFiles(path.join(root, 'src')),
  ...sourceFiles(path.join(root, 'webview-ui', 'src')),
]
  // Its own entries would otherwise satisfy the guard, which would make it a
  // test of nothing at all.
  .filter((file) => !file.endsWith('survivesReload.ts'))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

const named = new Set(INVENTED_STATE.map((entry) => entry.name));

describe('what the panel invents', () => {
  it('names every companion_* frame it puts in its own transcript', () => {
    // Matched where the frame is BUILT or FOLDED, both of which write the
    // literal after `type`. A bare grep for the prefix also finds it inside
    // the plan tool's mcp name and a memory key, neither of which is a frame.
    const frames = new Set(
      [...SOURCE.matchAll(/type\s*(?:!==|===|:)\s*'(companion_[a-z_]+)'/g)].map((m) => m[1])
    );
    expect(frames.size, 'the sweep found nothing, so it is testing nothing').toBeGreaterThan(2);
    expect([...frames].filter((frame) => !named.has(frame)).sort()).toEqual([]);
  });

  it('names every key it keeps something under', () => {
    const keys = new Set(
      [...SOURCE.matchAll(/'(claudeCodeCompanion\.[A-Za-z]+)'/g)].map((m) => m[1])
    );
    expect(keys.size, 'the sweep found nothing, so it is testing nothing').toBeGreaterThan(2);
    expect([...keys].filter((key) => !named.has(key)).sort()).toEqual([]);
  });

  it('makes every entry answer the question, rather than merely appearing', () => {
    // The entry is the whole point: a name with an empty `why` is a row added
    // to make this test pass, which is worse than no row - it reads as having
    // been thought about.
    for (const entry of INVENTED_STATE) {
      expect(entry.what.length, `${entry.name} says what it is`).toBeGreaterThan(20);
      expect(entry.why.length, `${entry.name} says why`).toBeGreaterThan(40);
    }
  });

  it('does not claim something survives while keeping it nowhere', () => {
    // The contradiction the whole file exists to make impossible to write.
    for (const entry of INVENTED_STATE) {
      if (entry.keptIn.where === 'nowhere') {
        expect(entry.survives, `${entry.name} is kept nowhere`).toBe(false);
      }
    }
  });

  it('points every named key and module at something that exists', () => {
    // A `keptIn` naming a key nothing writes, or a module that was renamed, is
    // an entry describing a panel that no longer exists.
    for (const entry of INVENTED_STATE) {
      if (entry.keptIn.where === 'globalState') {
        expect(SOURCE, `${entry.name} key is used`).toContain(`'${entry.keptIn.key}'`);
      }
      if (entry.keptIn.where === 'storage') {
        expect(
          () => readFileSync(path.join(root, entry.keptIn.where === 'storage' ? entry.keptIn.module : ''), 'utf8'),
          `${entry.name} module exists`
        ).not.toThrow();
      }
    }
  });

  it('still carries the two entries this guard was written for', () => {
    // Both shipped broken on 2026-08-28. If either name ever disappears from
    // the list, the thing it describes was deleted or renamed - and either way
    // the reasoning above needs re-reading rather than silently dropping.
    const dismissed = INVENTED_STATE.find((e) => e.name === 'claudeCodeCompanion.dismissedPlan');
    const workflow = INVENTED_STATE.find((e) => e.name === 'workflowSnapshots');
    expect(dismissed?.survives).toBe(true);
    expect(workflow?.survives).toBe(true);
  });
});
