import { useRef } from 'react';
import { useOverflows } from '../useOverflows';

/**
 * The command, address or input a card asks about, and a line saying so when
 * not all of it is in view.
 *
 * The box is a few lines high and scrolls. A command that pushes its real work
 * below forty blank lines looked complete and harmless in it.
 */
export function AskDetail({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const more = useOverflows(box, text);
  const lines = text.split('\n').length;
  return (
    <>
      <div className="ask-detail" ref={box}>
        {text}
      </div>
      {more && (
        <div className="ask-more">
          {lines > 1 ? `${lines} lines in all. Scroll to read the rest.` : 'There is more. Scroll to read the rest.'}
        </div>
      )}
    </>
  );
}
