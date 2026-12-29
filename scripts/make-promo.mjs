/**
 * The animations in the README: a short film of the whole thing for the top,
 * and a loop of a few seconds for each of its main features.
 *
 *   node scripts/make-promo.mjs                    all of them, into public/features-images
 *   node scripts/make-promo.mjs plan thinking      only these
 *     --to-folder <folder>                         somewhere else
 *     --dump <folder> --every <n>                  also write every nth frame as a PNG
 *     --from <s> --to <s> --no-gif                 only a stretch, and only the PNGs
 *
 * What each one shows is in `promoFilms.mjs`. This is the stage and the camera.
 *
 * Big words, the mascot and the window around the panel are drawn here. **The
 * panel in it is the real one**: the bundle the extension ships, in a frame,
 * fed the messages the host would send. So it cannot show a feature that does
 * not exist, and a run after the panel changes shows the change.
 *
 * Every frame is drawn at its own time rather than filmed: the page's clock is
 * stepped, each running animation is set to where it would be, and only then is
 * the picture taken. A slow machine records the same thing as a fast one, and
 * nothing stutters.
 *
 * GIFs because that is the one moving picture every place this is read shows:
 * the Marketplace page, the Extensions view and GitHub.
 */
import { chromium } from 'playwright';
import gifenc from 'gifenc';
import { PNG } from 'pngjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreview } from './previewServer.mjs';
import { FILMS } from './promoFilms.mjs';
import { THEMES } from './themes.mjs';

const { GIFEncoder, quantize, nearestColorIndex } = gifenc;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const VALUES = ['to-folder', 'dump', 'every', 'from', 'to'];
const flags = {};
const names = [];
for (let rest = process.argv.slice(2); rest.length > 0; ) {
  const word = rest.shift();
  const name = word.replace(/^--/, '');
  if (name === word && FILMS[word]) {
    names.push(word);
  } else if (name === 'no-gif') {
    flags[name] = true;
  } else if (name !== word && VALUES.includes(name) && rest.length > 0) {
    flags[name] = rest.shift();
  } else {
    console.error(`${word}: not a film or an option of this script. The films: ${Object.keys(FILMS).join(', ')}`);
    process.exit(1);
  }
}
const FOLDER = path.resolve(ROOT, flags['to-folder'] ?? 'public/features-images');
const FROM = Number(flags.from ?? 0);
const TO = Number(flags.to ?? Infinity);

const WIDTH = 960;
const HEIGHT = 600;
/** Milliseconds a frame. GIF counts in hundredths of a second, so this is a multiple of ten. */
const STEP = 50;
/**
 * How many frames at the end of a loop fade into its first one. What was said
 * goes first (`leaving`), or two conversations would lie on top of each other.
 */
const SEAM = 5;

/* ------------------------------------------------------------ the stage */

const shape = readFileSync(path.join(ROOT, 'webview-ui', 'src', 'mascotShape.ts'), 'utf8');
const body = /MASCOT_BODY =\s*'([^']+)'/.exec(shape)[1];
/** What a session's tab wears in VS Code: the extension's own icon, eyes and all. */
const tabIcon = readFileSync(path.join(ROOT, 'media', 'icon-color.svg'), 'utf8');
const eyes = /caret: \['([^']+)', '([^']+)'\]/.exec(shape).slice(1);

/** Runs in the page. `draw(t, pointer)` puts everything where it is at second `t`. */
function stage({ scenes, length, loops }) {
  const $ = (id) => document.getElementById(id);
  const clamp = (value) => Math.min(1, Math.max(0, value));
  const part = (t, from, to) => clamp((t - from) / (to - from));
  const out = (x) => 1 - (1 - x) ** 3;
  const inOut = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
  /** Past the end and back, for what lands with some weight. */
  const back = (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;

  /** Beside the title: midway between the top of the picture and the window. */
  const FACE = { x: 852, y: 15, size: 64 };
  const blinks = (t, times) => Math.min(1, ...times.map((at) => Math.abs(t - at) / 0.09));
  const mascot = (el, { x, y, size, look = 0, open = 1, squash = 0 }) => {
    el.style.width = `${size}px`;
    el.style.transform = `translate(${x}px, ${y}px) scale(${1 + squash * 0.12}, ${1 - squash * 0.16})`;
    for (const eye of el.querySelectorAll('.eye')) {
      eye.setAttribute('transform', `translate(${look} ${6.2 * (1 - open)}) scale(1 ${Math.max(0.12, open)})`);
    }
  };
  const line = (el, t, at, gone = 1e6) => {
    const x = back(part(t, at, at + 0.42));
    const leaving = part(t, gone, gone + 0.22);
    el.style.transform = `translateY(${(1 - x) * 34 - leaving * 26}px)`;
    el.style.opacity = String(clamp((t - at) / 0.14) * (1 - leaving));
  };

  const intro = (t) => {
    // The first line and the mascot arrive in the last half second and are
    // there when it starts again: the first frame is what a page shows while
    // the rest is loading, so it cannot be an empty one.
    const again = t > length - 0.7 ? t - length : t;
    const leave = again < 0 ? 0 : inOut(part(t, 2.7, 3.15));
    $('intro').style.visibility = again < 0 || t < 3.2 ? 'visible' : 'hidden';
    $('intro').style.transform = `translateY(${-leave * 620}px)`;
    const drop = out(part(again, -0.5, -0.16));
    mascot($('hello'), {
      x: 400,
      y: 96 - (1 - drop) * 320,
      size: 160,
      look: t > 0.7 && t < 1.05 ? -1 : t >= 1.05 && t < 1.45 ? 1 : 0,
      open: blinks(t, [0.4, 2.2]),
      squash: Math.max(0, 1 - Math.abs(again + 0.12) / 0.12),
    });
    line($('q1'), again, -0.42);
    line($('q2'), again, 1.1);
  };

  const outro = (t) => {
    const end = scenes.at(-1).end;
    $('outro').style.visibility = t > end - 0.1 ? 'visible' : 'hidden';
    const home = back(part(t, end + 0.05, end + 0.5));
    mascot($('bye'), { x: 116, y: 206 + (1 - home) * 60, size: 188, open: blinks(t, [end + 1.0, end + 1.9]), look: 0 });
    $('bye').style.opacity = String(part(t, end + 0.05, end + 0.2));
    line($('n1'), t, end + 0.18);
    line($('n2'), t, end + 0.32);
    line($('n3'), t, end + 0.6);
    // Out of the way before the question comes back.
    $('outro').style.transform = `translateY(${inOut(part(t, length - 1.0, length - 0.6)) * 620}px)`;
  };

  /** What a scene shows that is not the panel's: a terminal's lines, and somebody talking. */
  const props = (el, scene, t) => {
    for (const row of el.querySelectorAll('.term div')) {
      const at = Number(row.dataset.at);
      const typed = Number(row.dataset.typed);
      row.style.display = t >= at ? 'block' : 'none';
      row.textContent = typed ? row.dataset.text.slice(0, 2 + Math.round((row.dataset.text.length - 2) * part(t, at, at + typed))) : row.dataset.text;
    }
    if (scene.turns) {
      const shown = scene.turns.findLastIndex((from) => t >= from);
      el.querySelectorAll('.tab').forEach((tab, which) => tab.classList.toggle('is-behind', which !== shown));
      el.querySelectorAll('iframe').forEach((frame, which) => (frame.style.visibility = which === shown ? '' : 'hidden'));
    }
    if (scene.branches) {
      el.querySelector('.foot span').textContent = scene.branches.findLast(({ at }) => t >= at).name;
    }
    if (scene.voice) {
      const { from, to } = scene.voice;
      const talking = out(part(t, from, from + 0.15)) * (1 - part(t, to - 0.25, to));
      el.querySelectorAll('.wave i').forEach((bar, index) => {
        bar.style.height = `${6 + talking * (13 + 13 * Math.sin(t * 11 + index * 1.7) * Math.sin(t * 5.3 + index))}px`;
        bar.style.opacity = String(talking);
      });
    }
  };

  window.draw = (t, pointer, rings) => {
    if (!loops) {
      intro(t);
      outro(t);
    }
    scenes.forEach((scene, index) => {
      const el = $(`scene${index}`);
      const mine = t - scene.start;
      props(el, scene, mine);
      // A loop ends looking the way it began.
      const look = Math.floor(t / 1.1) % 2 && !(loops && t > length - 0.6) ? -1 : 0;
      if (loops) {
        mascot($(`face${index}`), { ...FACE, look, open: blinks(t, [1.5, length - 1.6]) });
        return;
      }
      const enter = out(part(mine, -0.12, 0.42));
      const exit = inOut(part(t, scene.end - 0.2, scene.end + 0.26));
      el.style.visibility = mine > -0.2 && t < scene.end + 0.3 ? 'visible' : 'hidden';
      const rise = index === 0 ? (1 - enter) * 520 : 0;
      const slide = index === 0 ? 0 : (1 - enter) * 980;
      el.querySelector('.window').style.transform = `translate(${slide - exit * 980}px, ${rise}px)`;
      const here = back(part(mine, 0.3, 0.7)) * (1 - inOut(part(t, scene.end - 0.3, scene.end - 0.05)));
      mascot($(`face${index}`), { ...FACE, y: FACE.y - (1 - here) * 90, look, open: blinks(t, [scene.start + 1.5, scene.end - 0.9]) });
      line(el.querySelector('.title span'), t, scene.start + 0.08, scene.end - 0.2);
    });
    $('rings').innerHTML = rings
      .map(({ x, y, width, height, since }) => {
        const grow = 5 + 9 * (1 - out(part(since, 0, 0.3)));
        const seen = part(since, 0, 0.12) * (1 - part(since, 1.1, 1.4));
        return `<div style="left:${x - grow}px;top:${y - grow}px;width:${width + grow * 2}px;height:${height + grow * 2}px;opacity:${seen}"></div>`;
      })
      .join('');
    const hand = $('hand');
    hand.style.visibility = pointer ? 'visible' : 'hidden';
    if (pointer) {
      // In from the lower right, a press, and away.
      const near = inOut(part(pointer.since, -0.7, -0.12));
      const press = Math.max(0, 1 - Math.abs(pointer.since) / 0.12);
      hand.style.transform = `translate(${pointer.x + (1 - near) * 190}px, ${pointer.y + (1 - near) * 120}px) scale(${1 - press * 0.18})`;
      hand.style.opacity = String(part(pointer.since, -0.7, -0.5) * (1 - part(pointer.since, 0.45, 0.7)));
    }
  };
}

const svg = (id) => `<svg id="${id}" viewBox="1 1 14 13"><mask id="m-${id}" maskUnits="userSpaceOnUse" x="0" y="-2" width="16" height="20"><rect x="0" y="-2" width="16" height="20" fill="#fff"/>${eyes
  .map((eye) => `<path class="eye" d="${eye}" fill="#000"/>`)
  .join('')}</mask><path d="${body}" fill="#2b1310" mask="url(#m-${id})"/></svg>`;


/** Where the window stands: its top edge, its tab row, and the panel under that. */
const TOP = 88;
const TABS = 36;
const PANEL = 434;
/** The bar of icons down its left side and the one along the bottom, which is how VS Code is known at a glance. */
const SIDE = 50;
const FOOT = 24;
const LEFT = 32;
const WINDOW = 896;
const ROOM = WINDOW - SIDE;
// Drawn here, after nobody's icon set: files, search, source control.
const BRANCH = '<svg viewBox="0 0 24 24"><circle cx="7" cy="5" r="2.5"/><circle cx="7" cy="19" r="2.5"/><circle cx="17" cy="8" r="2.5"/><path d="M7 7.5v9M17 10.5c0 4-10 2.500-10 6"/></svg>';
const SIDEBAR = `<div class="side"><svg viewBox="0 0 24 24"><path d="M8 7V3h8l4 4v11h-5"/><path d="M4 7h11v14H4z"/></svg><svg viewBox="0 0 24 24"><circle cx="14" cy="10" r="6"/><path d="M9.500 14.500L4 20"/></svg>${BRANCH}<div class="ours">${tabIcon}</div></div>`;


const quoted = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** Where each of a scene's panels stands across the window, in pixels. */
const columns = (scene) => {
  if (scene.tabbed) {
    return scene.panels.map(() => ({ left: 0, width: ROOM }));
  }
  let left = 0;
  return scene.panels.map((panel) => {
    const width = Math.round(ROOM * (panel.share ?? 1 / scene.panels.length));
    const column = { left, width };
    left += width;
    return column;
  });
};

const tabOf = (panel) => `${panel.terminal ? `<b>&gt;_</b>${panel.terminal}` : `${tabIcon}${panel.tab}`}<i>×</i>`;
const roomOf = (url, index, panel, which, width) =>
  panel.terminal
    ? `<div class="term">${panel.lines.map((row) => `<div class="${row.tone ?? ''}" data-at="${row.at}" data-typed="${row.typed ?? 0}" data-text="${quoted(row.text)}"></div>`).join('')}</div>`
    : `<iframe name="panel${index}-${which}" src="${url}" style="width:${width / panel.scale}px;height:${PANEL / panel.scale}px;transform:scale(${panel.scale})"></iframe>`;
const BEHIND = '<div class="tab is-behind"><b>TS</b>upload.ts</div>';
const column = (width, tabs, rooms) => `<div class="column" style="width:${width}px"><div class="tabs">${tabs}</div><div class="room">${rooms}</div></div>`;
/** The part of the window that holds the panels. */
const editor = (url, scene, index) => {
  const tab = (panel) => `<div class="tab">${tabOf(panel)}</div>`;
  const rooms = scene.panels.map((panel, which) => roomOf(url, index, panel, which, columns(scene)[which].width));
  return scene.tabbed
    ? column(ROOM, scene.panels.map(tab).join(''), rooms.join(''))
    : scene.panels.map((panel, which) => column(columns(scene)[which].width, tab(panel) + (scene.panels.length === 1 ? BEHIND : ''), rooms[which])).join('');
};

const html = (url, film) => `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: #ff9a8b; color: #2b1310;
    font-family: 'Segoe UI Variable Display', 'SF Pro Display', 'Segoe UI', system-ui, sans-serif; }
  .layer { position: absolute; inset: 0; }
  svg { position: absolute; left: 0; top: 0; transform-origin: 50% 100%; overflow: visible; }
  .big { position: absolute; font-weight: 700; letter-spacing: -0.03em; line-height: 1; white-space: nowrap; }
  .big span { display: inline-block; }
  .title { left: 34px; top: 22px; font-size: 42px; }
  .window { position: absolute; left: ${LEFT}px; top: ${TOP}px; width: ${WINDOW}px; height: ${TABS + PANEL + FOOT}px; border-radius: 12px; overflow: hidden;
    background: #1f1f1f; outline: 1px solid #3c2a27; }
  .side { position: absolute; left: 0; top: 0; bottom: ${FOOT}px; width: ${SIDE}px; background: #181818; border-right: 1px solid #2b2b2b; }
  .side svg { position: static; display: block; width: 24px; height: 24px; margin: 15px auto 0; fill: none; stroke: #868686; stroke-width: 1.5; overflow: visible; }
  .side .ours { margin: 13px 0 0; padding: 1px 0 1px 11px; border-left: 2px solid #fff; }
  .side .ours svg { width: 27px; height: 27px; margin: 0; stroke: none; }
  .foot { position: absolute; left: 0; right: 0; bottom: 0; height: ${FOOT}px; background: #181818; border-top: 1px solid #2b2b2b; color: #cccccc;
    font: 12.5px/22px 'Segoe UI', system-ui, sans-serif; padding-left: 14px; }
  .foot svg { position: static; width: 13px; height: 13px; vertical-align: -2px; margin-right: 5px; fill: none; stroke: #ccc; stroke-width: 1.6; }
  .editor { margin-left: ${SIDE}px; display: flex; }
  .tabs { height: ${TABS}px; background: #181818; display: flex; }
  .tab.is-behind { background: #181818; color: #9d9d9d; border-top-color: transparent; border-right: 1px solid #2b2b2b; }
  .tab.is-behind b { font: 700 11.5px 'Segoe UI', sans-serif; color: #519aba; }
  .tab { display: inline-flex; align-items: center; gap: 9px; height: ${TABS}px; padding: 0 18px; background: #1f1f1f; color: #fff;
    font: 14.5px 'Segoe UI', system-ui, sans-serif; border-top: 2px solid #ff9a8b; }
  .tab svg { position: static; width: 21px; height: 21px; }
  .tab i { font-style: normal; font-size: 19px; line-height: 1; color: #9d9d9d; margin: -2px 0 0 6px; }
  .tab b { font: 700 13px Consolas, 'Cascadia Mono', monospace; color: #9d9d9d; }
  .column + .column { border-left: 1px solid #3a3a3a; }
  .room { position: relative; height: ${PANEL}px; overflow: hidden; background: #1f1f1f; }
  .term { padding: 16px 16px; font: 17px/25px Consolas, 'Cascadia Mono', 'SF Mono', monospace; color: #d4d4d4; white-space: pre; }
  .term div { min-height: 25px; }
  .term .bad { color: #f48771; } .term .good { color: #89d185; } .term .link { color: #4daafc; }
  .wave { position: absolute; left: 758px; top: 9px; height: 70px; display: flex; align-items: center; gap: 6px; }
  .wave i { width: 6px; border-radius: 3px; background: #2b1310; }
  #rings div { position: absolute; border: 2.5px solid #ff9a8b; border-radius: 10px; }
  #hand { width: 34px; transform-origin: 0 0; }
  iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; }
</style>
${film.loop ? '' : `<div class="layer" id="intro">${svg('hello')}
  <div class="big" style="left:0;right:0;top:300px;text-align:center;font-size:54px"><span id="q1">More than the official extension</span></div>
  <div class="big" style="left:0;right:0;top:376px;text-align:center;font-size:54px"><span id="q2">for Claude Code in VS Code.</span></div>
</div>`}
${film.scenes
  .map(
    (scene, index) => `<div class="layer" id="scene${index}"${film.loop ? '' : ' style="visibility:hidden"'}>
  <div class="big title"><span>${scene.title}</span></div>
  ${scene.voice ? `<div class="wave">${'<i></i>'.repeat(7)}</div>` : ''}
  ${svg(`face${index}`)}
  <div class="window">${SIDEBAR}<div class="foot">${BRANCH}<span>main</span></div><div class="editor">${editor(url, scene, index)}</div></div></div>`
  )
  .join('')}
<div id="rings"></div>
<svg id="hand" viewBox="0 0 24 24" style="visibility:hidden"><path d="M4 2l15 11.500-6.700.900 3.900 7.300-3 1.500-3.800-7.400L4 20.500z" fill="#fff" stroke="#2b1310" stroke-width="1.6" stroke-linejoin="round"/></svg>
${film.loop ? '' : `<div class="layer" id="outro" style="visibility:hidden">${svg('bye')}
  <div class="big" style="left:360px;top:196px;font-size:104px"><span id="n1">Chatty</span></div>
  <div class="big" style="left:366px;top:312px;font-size:38px;letter-spacing:-0.02em"><span id="n2">Powered by Claude</span></div>
  <div class="big" style="left:367px;top:374px;font-size:26px;letter-spacing:-0.01em;font-weight:600"><span id="n3">Free and open source, for VS Code</span></div>
</div>`}`;

/* ------------------------------------------------------------ the camera */

/** Runs in every page: puts each running animation where it is at `now`, in milliseconds. */
function setAnimations(now) {
  const born = (window.__born ??= new Map());
  for (const animation of document.getAnimations()) {
    if (!born.has(animation)) {
      born.set(animation, now);
      animation.pause();
    }
    const at = now - born.get(animation);
    const { endTime } = animation.effect.getComputedTiming();
    if (at >= endTime) {
      animation.finish();
    } else {
      animation.currentTime = at;
    }
  }
}

/** Runs in every page: how much is still there of what was said, from 1 to 0. */
function leaving(left) {
  for (const element of document.querySelectorAll('.stream, .composer-place, textarea, .term')) {
    element.style.opacity = left < 1 ? String(left) : '';
  }
}

/** Runs in a panel: answers the questions it asks its host, from what the film says. */
function host({ files, ranges }) {
  const post = (message) => window.postMessage(message, '*');
  const answer = (message) => {
    if (message.type === 'readFilePreview' && files[message.path]) {
      const { svg, size, ...preview } = files[message.path];
      post({ type: 'filePreview', id: message.id, preview: svg ? { state: 'image', mime: 'image/svg+xml', bytes: new TextEncoder().encode(svg).buffer, size } : { size, ...preview } });
    }
    if (message.type === 'locateEdit' && ranges[message.editId]) {
      const [from, to] = ranges[message.editId];
      post({ type: 'editRange', editId: message.editId, from, to });
    }
  };
  const keep = window.__toHost.push.bind(window.__toHost);
  window.__toHost.push = (message) => {
    answer(message);
    return keep(message);
  };
}

/** Runs in a panel: where what a beat clicks is, in the panel's own pixels, once it is on screen. Pressed too, when told to. */
function whereIs([selector, words, press]) {
  const found = [...document.querySelectorAll(selector)].find((element) => element.textContent.includes(words) && element.checkVisibility());
  const box = found?.getBoundingClientRect();
  if (press) {
    found?.click();
  }
  return box && { x: box.left + Math.min(box.width / 2, 90), y: box.top + box.height / 2 };
}

async function film(browser, url, story) {
  const { scenes, length, loop = false } = story;
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  page.on('pageerror', (error) => console.log('page error:', String(error).slice(0, 200)));
  await page.clock.install({ time: new Date('2026-01-01T10:00:00') });
  await page.setContent(html(url, story));
  await page.evaluate(stage, { scenes: scenes.map(({ start, end, voice, branches, tabbed, panels }) => ({ start, end, voice, branches, turns: tabbed && panels.map(({ from }) => from) })), length, loops: loop });
  await page.clock.pauseAt(new Date('2026-01-01T10:00:10'));

  const panels = scenes.flatMap((scene, index) =>
    scene.panels.flatMap((panel, which) =>
      panel.terminal ? [] : [{ ...panel, start: scene.start, end: scene.end, left: LEFT + SIDE + columns(scene)[which].left, frame: page.frame({ name: `panel${index}-${which}` }) }]
    )
  );
  const settle = async (ms) => {
    for (let left = ms; left > 0; left -= 20) {
      await page.clock.runFor(20);
    }
  };
  const send = (frame, messages) => frame.evaluate((all) => all.forEach((message) => window.postMessage(message, '*')), messages);
  for (const { frame, before, files = {}, ranges = {} } of panels) {
    await frame.waitForSelector('.app');
    await frame.evaluate((variables) => {
      for (const [property, value] of Object.entries(variables)) {
        document.documentElement.style.setProperty(property, value);
      }
      document.body.style.cssText += ';background:var(--vscode-editor-background);color:var(--vscode-foreground);font-family:var(--vscode-font-family)';
    }, THEMES.dark);
    // The margin is VS Code's own doing, and nothing here gives it but this. The
    // one thing not as shipped is the button that jumps to the end, which would
    // stand over the code being shown.
    await frame.addStyleTag({ content: 'body { padding: 0 12px; } .jump-bottom { visibility: hidden; }' });
    await frame.evaluate(host, { files, ranges });
    await send(frame, before);
  }
  await settle(1500);
  for (const { frame, open } of panels) {
    if (open) {
      await frame.evaluate((selector) => document.querySelector(selector).click(), open);
    }
    // What came before the scene is there already, not arriving.
    await frame.evaluate(() => document.getAnimations().forEach((animation) => animation.effect.getComputedTiming().endTime === Infinity || animation.finish()));
  }
  await settle(600);

  const play = async ({ frame }, beat) => {
    if (beat.click) {
      const spot = await frame.evaluate(whereIs, [...beat.click, true]);
      if (!spot) {
        throw new Error(`nothing at ${beat.click[0]} says "${beat.click[1]}" to press`);
      }
    } else if (beat.key) {
      await frame.evaluate(
        (way) => document.body.dispatchEvent(new KeyboardEvent(`key${way}`, { code: 'ControlRight', key: 'Control', ctrlKey: way === 'down', bubbles: true, cancelable: true })),
        beat.key
      );
    } else if (beat.post) {
      await send(frame, typeof beat.post === 'function' ? beat.post(await page.evaluate(() => Date.now())) : beat.post);
    }
  };
  /** The pointer, for a click that is about to happen or just did. */
  const pointing = async (t) => {
    for (const [index, { start, branches = [], tabbed, panels }] of scenes.entries()) {
      const next = tabbed ? panels.findIndex(({ from }) => from > 0 && t > start + from - 0.7 && t < start + from + 0.7) : -1;
      if (next !== -1) {
        const spot = await page.evaluate(([scene, which]) => {
          const { left, top, width, height } = document.querySelectorAll(`#scene${scene} .tab`)[which].getBoundingClientRect();
          return { x: left + width / 2, y: top + height / 2 };
        }, [index, next]);
        return { ...spot, since: t - start - panels[next].from };
      }
      const change = branches.find(({ at }) => at > 0 && t > start + at - 0.7 && t < start + at + 0.7);
      if (change) {
        return { x: LEFT + 38, y: TOP + TABS + PANEL + FOOT / 2, since: t - start - change.at };
      }
    }
    for (const panel of panels) {
      const beat = panel.live.find(({ at, click, quiet }) => click && !quiet && t > panel.start + at - 0.7 && t < panel.start + at + 0.7);
      if (beat) {
        // Where it was pressed stays put, though what it opened may have moved it.
        const spot = beat.pressed ?? (await panel.frame.evaluate(whereIs, beat.click));
        const since = t - panel.start - beat.at;
        if (since >= -0.05) {
          beat.pressed = spot;
        }
        return spot && { x: panel.left + spot.x * panel.scale, y: TOP + TABS + spot.y * panel.scale, since };
      }
    }
    return undefined;
  };

  /** What just changed and is worth a look, for the 1.4 s that a ring stands around it. */
  const ringed = async (t) => {
    const rings = [];
    for (const panel of panels) {
      for (const beat of panel.live) {
        const since = t - panel.start - beat.at;
        if (beat.ring && since >= 0 && since < 1.4) {
          const box = await panel.frame.evaluate((selector) => {
            const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect();
            return { left, top, width, height };
          }, beat.ring);
          rings.push({ x: panel.left + box.left * panel.scale, y: TOP + TABS + box.top * panel.scale, width: box.width * panel.scale, height: box.height * panel.scale, since });
        }
      }
    }
    return rings;
  };
  const frames = [];
  const played = new Set();
  for (let index = 0; index * STEP < length * 1000; index += 1) {
    const now = index * STEP;
    const t = now / 1000;
    const pointer = await pointing(t);
    for (const panel of panels) {
      for (const beat of [...panel.live].sort((one, other) => one.at - other.at)) {
        if (!played.has(beat) && t >= panel.start + beat.at) {
          played.add(beat);
          await play(panel, beat);
        }
      }
    }
    await page.clock.runFor(STEP);
    for (const panel of panels) {
      if (t > panel.start - 0.3 && t < panel.end + 0.4) {
        await panel.frame.evaluate(setAnimations, now);
      }
    }
    // Skipped frames are played all the same, or what they set off would start here.
    if (t < FROM || t > TO) {
      continue;
    }
    if (loop) {
      const left = 1 - Math.min(1, Math.max(0, (t - (length - (SEAM * STEP) / 1000 - 0.3)) / 0.25));
      await page.evaluate(leaving, left);
      for (const panel of panels) {
        await panel.frame.evaluate(leaving, left);
      }
    }
    await page.evaluate(([at, hand, rings]) => window.draw(at, hand, rings), [t, pointer, await ringed(t)]);
    frames.push(new Uint8Array(PNG.sync.read(await page.screenshot({ type: 'png' })).data));
  }
  await page.close();
  if (loop && FROM === 0 && TO === Infinity) {
    for (let step = 1; step <= SEAM; step += 1) {
      const frame = frames.at(step - SEAM - 1);
      const share = step / (SEAM + 1);
      for (let at = 0; at < frame.length; at += 1) {
        frame[at] = Math.round(frame[at] * (1 - share) + frames[0][at] * share);
      }
    }
  }
  return frames;
}

/* ------------------------------------------------------------ the GIF */

/** How many colours of the palette are the picture's own commonest ones. */
const FLAT = 24;

function gif(frames) {
  // One palette for all of it, or the same grey would shimmer from frame to
  // frame. Drawn from frames across the whole length, since the stage is salmon
  // and the panel is grey.
  const samples = Array.from({ length: 12 }, (_, index) => frames[Math.floor(((index + 0.5) * frames.length) / 12)]);
  const sample = new Uint8Array(samples.reduce((sum, one) => sum + one.length, 0));
  samples.reduce((at, one) => (sample.set(one, at), at + one.length), 0);
  // The flat colours that cover most of the picture go in as they are. Averaged
  // with their neighbours, a dark grey bar took the green of the diff beside it.
  const counts = new Map();
  for (let at = 0; at < sample.length; at += 4) {
    const key = (sample[at] << 16) | (sample[at + 1] << 8) | sample[at + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const flat = [...counts].sort((one, other) => other[1] - one[1]).slice(0, FLAT);
  // And one entry is kept free for "the same as before".
  const palette = [...flat.map(([key]) => [key >> 16, (key >> 8) & 255, key & 255]), ...quantize(sample, 255 - FLAT, { format: 'rgb565' })];
  const SAME = palette.length;
  palette.push([255, 0, 255]);

  // By exact colour, not by gifenc's `applyPalette`. That one remembers the
  // nearest entry for a rounded colour from whichever pixel gets there first,
  // so one soft-edged pixel decided the colour of every flat surface near it.
  const nearest = new Map();
  const indexOf = (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    let found = nearest.get(key);
    if (found === undefined) {
      found = nearestColorIndex(palette.slice(0, SAME), [r, g, b]);
      nearest.set(key, found);
    }
    return found;
  };

  const encoder = GIFEncoder();
  let shown;
  let waiting;
  const write = () => waiting && encoder.writeFrame(waiting.indexed, WIDTH, HEIGHT, { palette, delay: waiting.delay, transparent: true, transparentIndex: SAME, dispose: 1 });
  for (const rgba of frames) {
    const indexed = new Uint8Array(rgba.length / 4);
    const next = new Uint8Array(rgba.length / 4);
    let changed = 0;
    for (let at = 0, px = 0; at < rgba.length; at += 4, px += 1) {
      next[px] = indexOf(rgba[at], rgba[at + 1], rgba[at + 2]);
      const same = shown !== undefined && shown[px] === next[px];
      indexed[px] = same ? SAME : next[px];
      changed += same ? 0 : 1;
    }
    if (waiting && changed === 0) {
      // Nothing moved: the picture before it stays up longer.
      waiting.delay += STEP;
      continue;
    }
    write();
    waiting = { indexed, delay: STEP };
    shown = next;
  }
  write();
  encoder.finish();
  return encoder.bytes();
}

const preview = await startPreview();
const browser = await chromium.launch();
try {
  for (const name of names.length > 0 ? names : Object.keys(FILMS)) {
    const frames = await film(browser, preview.url, FILMS[name]);
    if (flags.dump) {
      const folder = path.join(flags.dump, name);
      mkdirSync(folder, { recursive: true });
      frames.forEach((data, index) => {
        if (index % Number(flags.every ?? 8) === 0) {
          const png = new PNG({ width: WIDTH, height: HEIGHT });
          png.data = Buffer.from(data);
          writeFileSync(path.join(folder, `${String(index).padStart(3, '0')}.png`), PNG.sync.write(png));
        }
      });
    }
    if (flags['no-gif']) {
      console.log(`${name}: ${frames.length} frames`);
      continue;
    }
    const bytes = gif(frames);
    mkdirSync(FOLDER, { recursive: true });
    writeFileSync(path.join(FOLDER, `${name}.gif`), bytes);
    console.log(`${name}.gif - ${(bytes.length / 1024 / 1024).toFixed(2)} MB, ${(frames.length * STEP) / 1000} s`);
  }
} finally {
  await browser.close();
  await preview.close?.();
}
