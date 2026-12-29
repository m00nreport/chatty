import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { drawDiagram, drawnBefore, isDark, type Diagram } from '../diagram';
import { CodeBlock, CodeHead } from './CodeBlock';
import { Lightbox } from './Lightbox';

/**
 * The block still being written. Half a diagram often reads as a whole smaller
 * one, so drawing it would flash a new picture at every pause of the model.
 */
export const UnfinishedBlock = createContext(false);

const style = () => getComputedStyle(document.documentElement);
const darkNow = () => isDark(style().getPropertyValue('--vscode-editor-background'));

/** VS Code changes the theme by writing its colours onto the page anew. */
function watchTheme(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  return () => observer.disconnect();
}

/**
 * A `mermaid` fence: the diagram, with its source one press away. Until it is
 * drawn, and when it cannot be, it is the code block it would have been.
 */
export function DiagramBlock({ text }: { text: string }) {
  const unfinished = useContext(UnfinishedBlock);
  const dark = useSyncExternalStore(watchTheme, darkNow);
  const [latest, setLatest] = useState<{ text: string; diagram: Diagram }>();
  const [asSource, setAsSource] = useState(false);
  const [open, setOpen] = useState(false);

  // The last theme's picture stays up until the new one is there.
  const diagram = drawnBefore(text, dark) ?? (latest?.text === text ? latest.diagram : undefined);

  useEffect(() => {
    if (unfinished) {
      return;
    }
    let gone = false;
    void drawDiagram(text, dark, style().getPropertyValue('--vscode-font-family') || 'sans-serif').then((drawing) => {
      if (!gone && drawing) {
        setLatest({ text, diagram: drawing });
      }
    });
    return () => {
      gone = true;
    };
  }, [text, dark, unfinished]);

  if (!diagram || unfinished) {
    return <CodeBlock text={text} hint="mermaid" />;
  }

  const toggle = (
    <button type="button" className="code-copy" onClick={() => setAsSource(!asSource)}>
      {asSource ? 'Show diagram' : 'Show source'}
    </button>
  );
  if (asSource) {
    return <CodeBlock text={text} hint="mermaid" action={toggle} />;
  }
  return (
    <div className="code-block">
      <CodeHead label="diagram" text={text} copyLabel="Copy the diagram's source" action={toggle} />
      <button type="button" className="diagram" aria-label="Open the diagram larger" onClick={() => setOpen(true)}>
        <img src={diagram.src} width={diagram.width} height={diagram.height} alt="" />
      </button>
      <Lightbox src={open ? diagram.src : undefined} alt="Diagram" onClose={() => setOpen(false)} page />
    </div>
  );
}
