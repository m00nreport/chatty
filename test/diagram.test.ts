import { describe, expect, it } from 'vitest';
import { drawDiagram, drawnBefore, isDark, sized } from '../webview-ui/src/diagram';

const picture = (src: string) => decodeURIComponent(src.slice(src.indexOf(',') + 1));
const draw = (text: string, dark = true) => drawDiagram(text, dark, 'sans-serif');

describe('a mermaid fence, drawn', () => {
  it.each([
    ['flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Go]', 'Ready?'],
    ['graph LR\n  Проверка --> Загрузка', 'Загрузка'],
    ['sequenceDiagram\n  A->>B: hello', 'hello'],
    ['stateDiagram-v2\n  [*] --> Idle', 'Idle'],
    ['classDiagram\n  Panel <|-- Tab', 'Panel'],
    ['erDiagram\n  ORDER ||--|{ ITEM : has', 'ORDER'],
    ['gantt\n  title Release\n  dateFormat YYYY-MM-DD\n  Review :a, 2026-12-28, 1d', 'Release'],
    ['pie title Tokens\n  "Read" : 77', 'Read'],
    ['mindmap\n  root((Chatty))\n    See', 'Chatty'],
  ])('is a picture with a size of its own: %s', async (text, word) => {
    const diagram = await draw(text);
    expect(diagram?.width).toBeGreaterThan(10);
    expect(diagram?.height).toBeGreaterThan(10);
    const svg = picture(diagram!.src);
    expect(svg).toContain(word);
    expect(svg).toContain(`width="${diagram!.width}" height="${diagram!.height}"`);
  });

  it.each(['', '   ', 'flowchart LR\n  A[Never closed --> B', 'not a diagram', 'nosuchdiagram\n  a'])('is left as code when it cannot be read: %j', async (text) => {
    expect(await draw(text)).toBeUndefined();
    expect(drawnBefore(text, true)).toBeUndefined();
  });

  it('is known the second time, for the ground it was drawn on', async () => {
    const text = 'flowchart LR\n  once --> twice';
    expect(drawnBefore(text, true)).toBeUndefined();
    const diagram = await draw(text);
    expect(drawnBefore(text, true)).toBe(diagram);
    expect(drawnBefore(text, false)).toBeUndefined();
    expect((await draw(text, false))?.src).not.toBe(diagram?.src);
  });

  it('lets no script and no link out of the text', async () => {
    const diagram = await draw('flowchart LR\n  A["<img src=x onerror=alert(1)><script>alert(1)</script>"] --> B\n  click B "javascript:alert(1)"');
    // Its words may be there, as words: what counts is the tags and what is on them.
    const tags = picture(diagram!.src).replace(/>[^<]*</g, '><');
    expect(tags).not.toMatch(/<(?:script|img|image|a|foreignObject)\b|\son\w+=|javascript:/i);
  });
});

describe('the size written on a drawing', () => {
  it('comes from the box it was drawn in, in place of a share of the page', () => {
    expect(sized('<svg id="d" width="100%" viewBox="-50 -10 696.2 517" style="max-width: 696px"><g width="4"/></svg>')).toEqual({
      svg: '<svg width="697" height="517" id="d" viewBox="-50 -10 696.2 517" style="max-width: 696px"><g width="4"/></svg>',
      width: 697,
      height: 517,
    });
  });

  it.each(['', '<svg></svg>', '<svg viewBox="0 0 0 10"></svg>', '<svg viewBox="0 0 a b"></svg>', '<svg viewBox="0 0 10"></svg>'])('is nothing for %j', (svg) => {
    expect(sized(svg)).toBeUndefined();
  });
});

describe('a dark ground', () => {
  it.each([
    ['#1f1f1f', true],
    ['#ffffff', false],
    [' #fff ', false],
    ['#000', true],
    ['#1f1f1fff', true],
    ['rgb(255, 255, 255)', false],
    ['rgba(30, 30, 30, 0.9)', true],
    // The default, for a theme that says nothing that can be read.
    ['', true],
    ['transparent', true],
  ])('%j: %s', (colour, dark) => {
    expect(isDark(colour)).toBe(dark);
  });
});
