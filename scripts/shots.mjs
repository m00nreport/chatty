/**
 * The still pictures the README shows, taken from the preview rather than by
 * hand. The moving ones are `make-promo.mjs`.
 *
 * `verify-ui.mjs` photographs the whole panel because a screenshot there is
 * evidence: everything in frame is part of what is being checked. A README
 * picture is the opposite - it has one thing to say, and the composer, the
 * empty margin and half a neighbouring turn are all noise around it. So every
 * shot here is CLIPPED to the element it is about, with a little padding.
 *
 *   node scripts/shots.mjs            take every shot into scratch/shots/
 *   node scripts/shots.mjs --filter settings   just the ones whose name matches
 *   node scripts/shots.mjs --dump     print what each state puts on screen
 *   node scripts/shots.mjs --headed   watch it happen
 *
 * It drives `scripts/demo.mjs` - the same buttons the owner presses by hand in
 * `npm run preview` - so a state that is worth photographing is a state the
 * demo bar can already reach, and the two never drift apart.
 *
 * Its own preview server on its own port: the one on 4321 is usually the
 * owner's window, and taking it away to make a picture would be rude.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import { startPreview } from './previewServer.mjs';
import { THEMES } from './themes.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scratch', 'shots');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};
const headed = args.includes('--headed');
const dump = args.includes('--dump');
const filter = flag('filter', '');
/**
 * Wide enough that the panel is not cramped, and the demo bar sits in the
 * left margin rather than over the conversation. The clip is what decides how
 * wide a picture ends up, not this.
 */
const width = Number(flag('width', 1100));

/** The toolkit a shot is handed. Everything goes through the real UI. */
function toolkit(page) {
  const settle = (ms = 120) => page.waitForTimeout(ms);
  return {
    page,
    settle,
    /**
     * Press a button on the demo bar, by its exact label.
     *
     * By text rather than by role, because two of them are called "Waiting" -
     * one under Transcript and one under Sign in - and this takes the first,
     * which is the transcript one. A role query would refuse the ambiguity.
     */
    demo: async (label) => {
      await page.evaluate((wanted) => {
        const button = [...document.querySelectorAll('.demo-bar button')].find(
          (element) => element.textContent === wanted
        );
        if (!button) {
          throw new Error(`no demo button "${wanted}"`);
        }
        button.click();
      }, label);
      await settle();
    },
    /**
     * Open one of the composer's menus, by the title of the menu it opens.
     *
     * `data-menu`, not the tooltip: since 2026-10-18 the Settings trigger's
     * tooltip names the model and the effort, so looking it up by "Settings"
     * found nothing.
     *
     * `element.click()` rather than Playwright's, for both this and the rows
     * below. Playwright clicks at a POINT: it waits for the element to be
     * stable (the composer animates its own height, so it is not), and then
     * hits whatever is topmost there. Both cost a thirty-second timeout here
     * before the menu had even opened. A DOM click fires React's onClick
     * directly and cares about neither.
     */
    menu: async (title) => {
      await page.evaluate((wanted) => {
        const trigger = document.querySelector(`.pick-trigger[data-menu="${wanted}"]`);
        if (!trigger) {
          throw new Error(`no menu called "${wanted}"`);
        }
        trigger.click();
      }, title);
      await settle(200);
    },
    /** Click a row inside the open menu, by its label. */
    row: async (label) => {
      await page.evaluate((wanted) => {
        const popup = [...document.querySelectorAll('.pick-popup')].pop();
        if (!popup) {
          throw new Error('no menu is open');
        }
        const rows = [...popup.querySelectorAll('button, [role="option"]')];
        const target = rows.find(
          (row) =>
            row.querySelector('.pick-option-label')?.textContent.trim() === wanted ||
            row.textContent.trim().startsWith(wanted)
        );
        if (!target) {
          const names = rows.map((row) => row.textContent.trim().slice(0, 24));
          throw new Error(`no row "${wanted}" - rows are ${JSON.stringify(names)}`);
        }
        // Hover first, as a hand does. The menu keeps its own cursor, which
        // starts on the first row: click without this and the picture has TWO
        // rows lit, the one being opened and the one the cursor never left.
        target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        target.click();
      }, label);
      await settle(200);
    },
    /**
     * Open a fold, the way a click on its summary does.
     *
     * Every fold in the panel is a real <details>, and the ones worth
     * photographing open to show what they are about - a collapsed one is a
     * single line saying a feature exists rather than showing it.
     */
    expand: async (selector, index = 0) => {
      await page.locator(`${selector} > summary`).nth(index).click({ force: true });
      await settle();
    },
    /**
     * Leave only one element painted. A menu floats over the message box, and
     * the padding around a clip of it showed slices of the box's border and
     * its controls behind - noise at both edges of the picture.
     */
    isolate: async (selector) => {
      await page.evaluate((wanted) => {
        const element = [...document.querySelectorAll(wanted)].pop();
        if (!element) {
          throw new Error(`nothing matches "${wanted}"`);
        }
        document.body.style.visibility = 'hidden';
        element.style.visibility = 'visible';
      }, selector);
    },
    /** Take the transcript out of the picture, for a shot of something over it. */
    hideTranscript: async () => {
      await page.evaluate(() => {
        document.querySelector('.stream').style.visibility = 'hidden';
      });
    },
  };
}

/**
 * What to photograph.
 *
 * `clip` is a list of selectors: the picture is the box around all of them,
 * so a feature that is two elements apart on screen (a bubble and the strip
 * under it) is one shot rather than two.
 */
const SHOTS = [
  {
    name: 'send-modes',
    what: 'Steer, Interrupt and Queue, with what each one does',
    run: async (ui) => {
      await ui.menu('Settings');
      await ui.row('Sending mid-turn');
      await ui.isolate('.pick-popup');
    },
    clip: ['.pick-popup'],
  },
  // The two README settings pictures were taken by hand in One Dark until
  // 2026-09-23 and showed a model list three releases old. Recipes now, in the
  // same theme as every other picture, so a menu change retakes them too.
  //
  // The transcript is hidden for these two; the menu is the subject, and
  // nothing about it depends on it.
  {
    name: 'settings-models',
    what: 'The model menu, with the legacy models under their own heading',
    run: async (ui) => {
      await ui.hideTranscript();
      await ui.menu('Settings');
      await ui.row('Model');
      await ui.isolate('.pick-popup');
    },
    clip: ['.pick-popup'],
  },
  {
    name: 'settings-appearance',
    what: 'A switch for each part of the panel',
    run: async (ui) => {
      await ui.hideTranscript();
      await ui.menu('Settings');
      await ui.row('Appearance');
      await ui.isolate('.pick-popup');
    },
    clip: ['.pick-popup'],
  },
  {
    name: 'queued-message',
    what: 'A sent message waiting its turn, saying so',
    run: async (ui) => {
      await ui.demo('Queued send');
      await ui.settle(500);
    },
    // The badge hangs OUTSIDE the bubble, to its left, so a clip of the
    // bubble alone cuts it in half - which is the whole subject of the shot.
    clip: ['.turn-user:has(.turn-queued)', '.turn-queued'],
    pad: 8,
  },
  {
    name: 'forked-skill',
    what: 'A slash command working in a box of its own',
    run: async (ui) => {
      await ui.demo('Forked skill');
      await ui.expand('details.agent', 1);
      await ui.expand('.agent-body > details.fold', 0);
    },
    clip: [".stream-content > details.agent:last-of-type"],
  },
  {
    name: 'permission',
    what: 'Being asked before a tool runs',
    run: async (ui) => {
      await ui.demo('Permission');
    },
    // The first card only: the state grew to three since this was last taken,
    // and the box around all of them reached into the folder row below.
    clip: ['.asks > :first-child'],
    pad: 6,
  },
  {
    name: 'questions',
    what: 'A question card, with a row for your own answer',
    run: async (ui) => {
      await ui.demo('Questions');
    },
    clip: ['.ask.question'],
  },
  {
    name: 'web-search',
    what: 'A web search with the sites it found',
    run: async (ui) => {
      await ui.demo('Web search');
    },
    clip: ['.tool-web'],
    pad: 8,
  },
  {
    name: 'file-edits',
    what: 'A file change as a diff you can undo',
    run: async (ui) => {
      await ui.demo('Edits');
      // Compact work is on by default and folds the edits under one line,
      // which draws its rows only once it is open.
      await ui.page.evaluate(() => {
        document.querySelector('.stream-content > .work:last-child .work-head').click();
      });
      await ui.settle(400);
      // The line above the first edit sits inside the padding of the clip.
      await ui.page.evaluate(() => {
        for (const row of document.querySelectorAll('.work-head, .work-row:not(:has(.fold.edit))')) {
          row.style.visibility = 'hidden';
        }
      });
      await ui.expand('details.fold.edit', 0);
    },
    // Discard and Open are opacity 0 until the row is under the pointer, so
    // without this the picture is a diff and the sentence about undoing it
    // has nothing to point at.
    hover: '.fold.edit > summary',
    clip: ['details.fold.edit'],
  },
  {
    name: 'compaction',
    what: 'The line where the conversation was compacted',
    run: async (ui) => {
      await ui.demo('Compacted');
    },
    clip: ['.turn-compaction'],
    pad: 16,
  },
  {
    name: 'session-history',
    what: 'Past sessions on the opening screen',
    run: async (ui) => {
      await ui.demo('History');
      await ui.settle(900);
    },
    clip: ['.empty'],
    pad: 10,
  },
  {
    name: 'usage-meters',
    what: 'Cost, tokens, context and the plan limits',
    run: async (ui) => {
      await ui.demo('Usage');
    },
    clip: ['.composer-controls'],
    pad: 12,
  },
  {
    name: 'remote',
    what: 'The session opened on the phone',
    run: async (ui) => {
      await ui.demo('Remote');
    },
    clip: ['.composer'],
    pad: 4,
  },
  {
    name: 'waiting',
    what: 'Waiting rather than stuck, and the limits saying when they reset',
    run: async (ui) => {
      await ui.demo('Waiting');
    },
    clip: ['.turn-note'],
    pad: 10,
  },
  {
    name: 'memory',
    what: 'What the panel recalled from memory',
    run: async (ui) => {
      await ui.demo('Memory recall');
      await ui.expand('.stream-content > details.fold', 1);
    },
    clip: ['.stream-content > details.fold:has(.memory-row)'],
  },
  {
    name: 'clickable-paths',
    what: 'An answer with code and file names that open',
    run: async () => {},
    clip: ['.stream-content > .turn-text:not(.turn-streaming)'],
    pad: 12,
  },
  {
    name: 'attachments',
    what: 'Images and files on the message box',
    run: async (ui) => {
      await ui.demo('Attachments');
    },
    clip: ['.composer'],
    pad: 4,
  },
  {
    name: 'stop-all',
    what: 'One button for every agent still running',
    run: async (ui) => {
      await ui.demo('Subagents');
    },
    clip: ['.composer-actions', '.live-agents'],
    pad: 12,
  },
];

const chosen = SHOTS.filter((shot) => !filter || shot.name.includes(filter));
if (chosen.length === 0) {
  console.error(`No shot matches "${filter}".`);
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });

const preview = await startPreview({ demo: true });
const browser = await chromium.launch({ headless: !headed });
const problems = [];
const made = [];

try {
  for (const shot of chosen) {
    // A fresh page per shot, for the reason verify-ui gives: what the last
    // state left behind is not a starting condition any session has.
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      // Twice the pixels. GitHub and the Marketplace both cap an image at the
      // column width, so the extra ones land as sharpness rather than size.
      deviceScaleFactor: 2,
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (event) => {
      if (event.type() === 'error') {
        errors.push(event.text());
      }
    });

    await page.goto(preview.url);
    await page.waitForSelector('.app');
    // The demo applies whatever theme was last chosen in localStorage; say it
    // outright so a shot never depends on what a previous run left there.
    await page.evaluate((variables) => {
      for (const [name, value] of Object.entries(variables)) {
        document.documentElement.style.setProperty(name, value);
      }
      document.body.style.background = 'var(--vscode-editor-background)';
      document.body.style.color = 'var(--vscode-foreground)';
      document.body.style.fontFamily = 'var(--vscode-font-family)';
      localStorage.setItem('demo-theme', 'dark');
    }, THEMES.dark);
    await page.waitForTimeout(200);

    const ui = toolkit(page);
    try {
      await shot.run(ui);
    } catch (error) {
      // What is on screen when a step could not find what it wanted: the
      // message alone says a locator timed out, which is never the question.
      const menus = await page.evaluate(() =>
        [...document.querySelectorAll('.pick-popup')].map((popup) =>
          popup.textContent.replace(/\s+/g, ' ').trim().slice(0, 200)
        )
      );
      problems.push(
        `${shot.name}: threw - ${error.message.split('\n')[0]}` +
          (menus.length ? `\n      menus on screen: ${JSON.stringify(menus)}` : '\n      no menu open')
      );
      await page.close();
      continue;
    }
    // A reload (History) throws the theme away with the page.
    await page.evaluate((variables) => {
      for (const [name, value] of Object.entries(variables)) {
        document.documentElement.style.setProperty(name, value);
      }
      document.body.style.background = 'var(--vscode-editor-background)';
      document.body.style.color = 'var(--vscode-foreground)';
      document.body.style.fontFamily = 'var(--vscode-font-family)';
    }, THEMES.dark);

    if (dump) {
      const outline = await page.evaluate(() => {
        const rows = [];
        for (const element of document.querySelectorAll('.stream-content > *, .composer, .empty')) {
          const rect = element.getBoundingClientRect();
          rows.push(
            `${element.tagName.toLowerCase()}.${element.className || '(none)'} ` +
              `[${Math.round(rect.width)}x${Math.round(rect.height)} at ${Math.round(rect.top)}] ` +
              `${element.textContent.replace(/\s+/g, ' ').trim().slice(0, 90)}`
          );
        }
        return rows;
      });
      console.log(`\n=== ${shot.name} ===`);
      for (const row of outline) {
        console.log(`  ${row}`);
      }
      for (const error of errors) {
        console.log(`  !! ${error}`);
      }
      await page.close();
      continue;
    }

    // The pointer sits wherever the last click left it, and a screenshot
    // catches whatever it is hovering. Park it, then take the bar away.
    await page.mouse.move(0, 0);
    await page.evaluate(() => {
      const bar = document.querySelector('.demo-bar');
      if (bar) {
        bar.style.display = 'none';
      }
    });
    // And put it back deliberately, where a shot wants a control that only
    // exists under the pointer.
    if (shot.hover) {
      await page.locator(shot.hover).first().hover({ force: true });
    }
    await page.waitForTimeout(150);

    const box = await page.evaluate(
      ({ selectors, pad }) => {
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        let found = 0;
        for (const selector of selectors) {
          for (const element of document.querySelectorAll(selector)) {
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) {
              continue;
            }
            found += 1;
            left = Math.min(left, rect.left);
            top = Math.min(top, rect.top);
            right = Math.max(right, rect.right);
            bottom = Math.max(bottom, rect.bottom);
          }
        }
        if (found === 0) {
          return null;
        }
        const view = { width: window.innerWidth, height: window.innerHeight };
        const x = Math.max(0, Math.floor(left - pad));
        const y = Math.max(0, Math.floor(top - pad));
        return {
          found,
          x,
          y,
          width: Math.min(view.width - x, Math.ceil(right - left + pad * 2)),
          height: Math.min(view.height - y, Math.ceil(bottom - top + pad * 2)),
        };
      },
      { selectors: shot.clip, pad: shot.pad ?? 10 }
    );

    if (!box || box.width <= 0 || box.height <= 0) {
      problems.push(`${shot.name}: nothing matched ${shot.clip.join(', ')}`);
      await page.close();
      continue;
    }

    const file = path.join(OUT, `${shot.name}.png`);
    await page.screenshot({
      path: file,
      clip: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
    made.push(`${path.relative(process.cwd(), file)}  ${box.width}x${box.height} (${box.found} el)`);
    for (const error of errors) {
      problems.push(`${shot.name}: console error - ${error}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await preview.close();
}

if (!dump) {
  console.log(`\n${made.length} of ${chosen.length} shots in scratch/shots/`);
  for (const line of made) {
    console.log(`  ${line}`);
  }
}
if (problems.length > 0) {
  console.error(`\n${problems.length} problems:`);
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}
