import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  PLAN_FRESH_MS,
  PLAN_LINGER_MS,
  freshSince,
  lingerUntil,
  nextPlanSeen,
  planKey,
} from '../webview-ui/src/session/planMotion';
import type { PlanItem } from '../src/types';

const plan = (...statuses: PlanItem['status'][]): PlanItem[] =>
  statuses.map((status, index) => ({ title: `Step ${index + 1}`, status }));

/**
 * Which steps of the plan pin are marked as just changed. Why only a change
 * the pin saw: `session/planMotion.ts`.
 */
describe('plan motion', () => {
  // Two copies of one time: CSS cannot read the constant.
  it('glows in the stylesheet for as long as a step counts as fresh', () => {
    const css = readFileSync(path.join(__dirname, '..', 'webview-ui', 'src', 'main.css'), 'utf8');
    const runs = [...css.matchAll(/animation: plan-glow ([\d.]+)s /g)].map((match) => Number(match[1]) * 1000);
    expect(runs.length).toBeGreaterThan(0);
    expect(new Set(runs)).toEqual(new Set([PLAN_FRESH_MS]));
  });

  it('marks nothing on the first sight of a plan, however far along it is', () => {
    const items = plan('completed', 'in_progress', 'pending');
    const seen = nextPlanSeen(new Map(), items, 1000);
    expect(freshSince(seen, planKey(items[0]!, 0), 'completed', 1000)).toBeUndefined();
    expect(freshSince(seen, planKey(items[1]!, 1), 'in_progress', 1000)).toBeUndefined();
  });

  it('marks a step ticked and the next one started, at the moment it saw them', () => {
    let seen = nextPlanSeen(new Map(), plan('in_progress', 'pending'), 1000);
    const after = plan('completed', 'in_progress');
    seen = nextPlanSeen(seen, after, 2000);
    expect(freshSince(seen, planKey(after[0]!, 0), 'completed', 2100)).toBe(2000);
    expect(freshSince(seen, planKey(after[1]!, 1), 'in_progress', 2100)).toBe(2000);
  });

  it('lets go once the moment has passed', () => {
    let seen = nextPlanSeen(new Map(), plan('in_progress'), 0);
    seen = nextPlanSeen(seen, plan('completed'), 1000);
    expect(freshSince(seen, planKey(plan('completed')[0]!, 0), 'completed', 1000 + PLAN_FRESH_MS)).toBeUndefined();
  });

  it('is unchanged by rendering the same plan again', () => {
    let seen = nextPlanSeen(new Map(), plan('in_progress'), 0);
    seen = nextPlanSeen(seen, plan('completed'), 1000);
    const again = nextPlanSeen(seen, plan('completed'), 1200);
    expect(freshSince(again, planKey(plan('completed')[0]!, 0), 'completed', 1200)).toBe(1000);
  });

  it('keeps a finished plan up just long enough to see its last tick', () => {
    let seen = nextPlanSeen(new Map(), plan('completed', 'in_progress'), 0);
    seen = nextPlanSeen(seen, plan('completed', 'completed'), 1000);
    expect(lingerUntil(seen, plan('completed', 'completed'), 1100)).toBe(1000 + PLAN_LINGER_MS);
    expect(lingerUntil(seen, plan('completed', 'completed'), 1000 + PLAN_LINGER_MS)).toBeUndefined();
  });

  it('does not keep up a plan that was finished when the pin first saw it', () => {
    const seen = nextPlanSeen(new Map(), plan('completed', 'completed'), 0);
    expect(lingerUntil(seen, plan('completed', 'completed'), 10)).toBeUndefined();
  });

  it('does not linger on an unfinished plan', () => {
    const seen = nextPlanSeen(new Map(), plan('completed', 'pending'), 0);
    expect(lingerUntil(seen, plan('completed', 'pending'), 10)).toBeUndefined();
  });
});
