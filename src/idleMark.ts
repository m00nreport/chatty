/**
 * The field a compaction boundary carries when the panel itself started the
 * compaction because the session sat idle (`idleCompaction.ts`). The host
 * puts it on - live and on a reopened session - and the panel reads it to say
 * "while idle" rather than "by hand".
 *
 * Its own module, with no imports, so the panel can share the spelling
 * without bundling the host's restore helpers that `idleCompaction.ts`
 * needs.
 */
export const IDLE_MARK = 'companion_idle';
