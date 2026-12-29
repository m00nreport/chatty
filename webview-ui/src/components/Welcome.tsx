import type { ReactNode } from 'react';
import { Mascot } from './Mascot';

/**
 * The top of the opening screen, whichever one it is: the usual one, the one
 * with nothing to run and the one with nobody signed in.
 *
 * It was the name and the sentence on two lines of the same grey text, so
 * nothing on the first screen anyone sees was the first thing on it.
 */
export function Welcome({ children }: { children: ReactNode }) {
  return (
    <div className="empty-title">
      <span className="empty-mark" aria-hidden="true">
        <Mascot face="reopening" />
      </span>
      <div className="empty-name">Chatty</div>
      <div>{children}</div>
    </div>
  );
}
