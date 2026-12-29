import { describe, it, expect } from 'vitest';
import { KEEP_PLANNING_MESSAGE, planFrom, PLAN_MODE_TOOL } from '../src/planMode';

describe('reading the plan out of the call that proposes it', () => {
  it('is the tool the CLI actually names', () => {
    // The interception hangs off this string; a typo would silently fall back
    // to the permission dialog, which is the state being fixed.
    expect(PLAN_MODE_TOOL).toBe('ExitPlanMode');
  });

  it('takes the plan whole', () => {
    // Measured: the plan IS the input, as Markdown, and the bridge sends no
    // title or description for this tool - so there is nothing else to show.
    const plan = '# Add a flag\n\n## Steps\n\n1. Find the parser\n2. Wire it';
    expect(planFrom({ plan })).toBe(plan);
  });

  it('trims the edges rather than opening on blank lines', () => {
    expect(planFrom({ plan: '\n\n# Plan\n\n' })).toBe('# Plan');
  });

  it('sends a call with no plan back to the permission dialog', () => {
    // Undefined, not an empty card: a call nobody can read is still one worth
    // being able to refuse.
    expect(planFrom({ plan: '   ' })).toBeUndefined();
    expect(planFrom({})).toBeUndefined();
    expect(planFrom({ plan: 42 })).toBeUndefined();
    expect(planFrom(null)).toBeUndefined();
  });
});

describe('what the model is told when the plan is not agreed', () => {
  it('stops it rather than sending it round again', () => {
    // Measured: a bare denial keeps the session in plan mode and the model does
    // try again - but left to itself it revises on its own guesses and asks a
    // second time inside the same turn. The button means "I have something to
    // say", so waiting is the behaviour wanted.
    expect(KEEP_PLANNING_MESSAGE).toContain('wait');
    expect(KEEP_PLANNING_MESSAGE).toContain('Do not start');
  });

  it('does not read as a refusal', () => {
    // Nothing is being refused. A message that says so makes the model
    // apologise and back away from work it was right to propose.
    expect(KEEP_PLANNING_MESSAGE.toLowerCase()).not.toContain('denied');
  });
});
