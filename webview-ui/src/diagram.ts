/**
 * A `mermaid` fence as the picture it describes.
 *
 * Mermaid comes in a chunk of its own the first time a diagram is there to be
 * drawn, and each kind of diagram in another, so a chat without one is not
 * opened any slower for it.
 *
 * **The picture is an image, not markup.** The text is the model's, or a web
 * page's it repeated, and Mermaid has had a run of advisories about text that
 * got out of its diagram as style or script. In an image none of it can: an
 * SVG shown by an `<img>` runs nothing, loads nothing and styles nothing but
 * itself. It is also why the panel's security policy stays as it is.
 */
export type Diagram = { src: string; width: number; height: number };

/** The SVG with its size written on it. Mermaid says "as wide as there is room", and an image has no room of its own. */
export function sized(svg: string): { svg: string; width: number; height: number } | undefined {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0];
  const box = root && /\bviewBox="([^"]+)"/.exec(root)?.[1].trim().split(/[\s,]+/).map(Number);
  if (!root || !box || box.length !== 4 || !(box[2] > 0) || !(box[3] > 0)) {
    return undefined;
  }
  const [width, height] = [Math.ceil(box[2]), Math.ceil(box[3])];
  const bare = root.replace(/\s(?:width|height)="[^"]*"/g, '');
  return { svg: svg.replace(root, () => bare.replace('<svg', () => `<svg width="${width}" height="${height}"`)), width, height };
}

/**
 * Whether a VS Code colour is a dark one: `#1f1f1f`, or `rgb(31, 31, 31)` as
 * some themes have it. What cannot be read counts as dark, VS Code's default.
 */
export function isDark(colour: string): boolean {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(colour.trim())?.[1];
  const parts = hex
    ? (hex.length < 6 ? [...hex].map((digit) => digit + digit) : hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16))
    : (/^rgba?\(([^)]+)\)/i.exec(colour.trim())?.[1].split(/[\s,/]+/).map(Number) ?? []);
  const [red, green, blue] = parts;
  const light = 0.299 * red + 0.587 * green + 0.114 * blue;
  return !(light > 128);
}

/** Drawn already, by ground and text: a reply is drawn again when it ends, and when a tab is come back to. */
const drawn = new Map<string, Diagram>();
/** Enough for a long chat's worth, and a bound on it. */
const KEPT = 100;
const keyOf = (text: string, dark: boolean) => `${dark ? 'dark' : 'light'}\n${text}`;

/** The picture if it has been drawn before, so that a second mount starts with it instead of with the source. */
export function drawnBefore(text: string, dark: boolean): Diagram | undefined {
  return drawn.get(keyOf(text, dark));
}

let count = 0;

/** Draws it, or gives nothing when the text is no diagram Mermaid can read. */
export async function drawDiagram(text: string, dark: boolean, fontFamily: string): Promise<Diagram | undefined> {
  const key = keyOf(text, dark);
  const before = drawn.get(key);
  if (before) {
    return before;
  }
  try {
    const { default: mermaid } = await import('mermaid');
    // Every time: the theme of a drawing is asked for here and nowhere else.
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily });
    count += 1;
    const picture = sized((await mermaid.render(`diagram-${count}`, text)).svg);
    if (!picture) {
      return undefined;
    }
    const { svg, width, height } = picture;
    const diagram = { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width, height };
    if (drawn.size >= KEPT) {
      drawn.delete(drawn.keys().next().value as string);
    }
    drawn.set(key, diagram);
    return diagram;
  } catch {
    // Half a diagram, a typo of the model's, a kind this Mermaid does not
    // know: the source is what is left to show, and it says more than an error.
    return undefined;
  }
}
