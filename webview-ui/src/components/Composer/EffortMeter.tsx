/**
 * The reasoning effort on the Settings trigger, as the menu's own track in
 * miniature: one bar per level, rising, lit up to the current one.
 *
 * It replaced a letter code ("Opus 5.5 · XH") that had to be learned before it
 * said anything. Bars in `currentColor`, so it follows the trigger - quiet at
 * rest, Ultracode's purple when that is on. The tooltip carries the word.
 */
export function EffortMeter({ lit, rungs }: { lit: number; rungs: number }) {
  return (
    <span className="effort-meter" aria-hidden="true">
      {Array.from({ length: rungs }, (_, index) => (
        <span
          key={index}
          className={index < lit ? 'effort-meter-bar is-lit' : 'effort-meter-bar'}
          // Rising from a third of the height to all of it, whatever the count.
          style={{ height: `${Math.round(((index + 1) / rungs) * 70 + 30)}%` }}
        />
      ))}
    </span>
  );
}
