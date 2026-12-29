/**
 * Looks at the panel, in both VS Code themes, without a dev-host window.
 *
 * The webview's whole input surface is the typed protocol, so the built bundle
 * runs in an ordinary browser with one stand-in for `acquireVsCodeApi` and is
 * driven by posting the same messages the host posts. A scenario therefore
 * exercises the real reducer, the real components and the real CSS - not a
 * mock of any of them.
 *
 *   npm run verify                  every scenario, both themes
 *   npm run verify -- --filter plan only the ones whose name contains "plan"
 *   npm run verify -- --theme dark  one theme
 *   npm run verify -- --headed      watch it happen
 *
 * Screenshots land in .verify/ (gitignored) as <scenario>-<theme>.png. They
 * are the point as much as the assertions are: an assertion says the element
 * exists, only the picture says it looks right.
 *
 * What this CANNOT see, because there is no VS Code here: the extension host.
 * Panel lifecycle, the Sessions tree and its drop controller, the CSP string
 * and the executable lookup are all host-side. Those are `npm run test` (unit)
 * and, when it matters, a dev-host window.
 */
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import { startPreview } from './previewServer.mjs';
import { THEMES } from './themes.mjs';
import { scenarios } from './scenarios.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.verify');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};
const headed = args.includes('--headed');
const filter = flag('filter', '');
const themeArg = flag('theme', 'both');
/** Panel width. The real one is a side-by-side editor tab, often narrow. */
const width = Number(flag('width', 900));
const themeNames = themeArg === 'both' ? Object.keys(THEMES) : [themeArg];

/** An assertion that says what it wanted, not just that it failed. */
function makeExpect(failures, scenario, theme) {
  return (actual, wanted, what) => {
    const same = JSON.stringify(actual) === JSON.stringify(wanted);
    if (!same) {
      failures.push(
        `${scenario}/${theme}: ${what}\n      wanted ${JSON.stringify(wanted)}\n      got    ${JSON.stringify(actual)}`
      );
    }
  };
}

/** The toolkit a scenario is handed. Everything goes through the real UI. */
function toolkit(page, expect) {
  const settle = () => page.waitForTimeout(60);

  const post = async (message) => {
    await page.evaluate((m) => window.postMessage(m, '*'), message);
    await settle();
  };

  return {
    page,
    expect,
    post,
    stream: async (...messages) => {
      for (const payload of messages) {
        await post({ type: 'sdkMessage', payload });
      }
    },
    type: async (text) => {
      await page.locator('.composer textarea').fill(text);
      await settle();
    },
    click: async (label) => {
      await page.getByRole('button', { name: label, exact: true }).first().click();
      await settle();
    },
    /** Paste generated PNGs through the same event a screenshot arrives on. */
    pasteImages: async (fills) => {
      await page.evaluate(async (colours) => {
        const make = (fill) =>
          new Promise((resolve) => {
            const canvas = document.createElement('canvas');
            canvas.width = 240;
            canvas.height = 120;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = fill;
            ctx.fillRect(0, 0, 240, 120);
            ctx.fillStyle = '#fff';
            ctx.font = '18px sans-serif';
            ctx.fillText('screenshot', 16, 66);
            canvas.toBlob(
              (blob) => resolve(new File([blob], 'shot.png', { type: 'image/png' })),
              'image/png'
            );
          });
        const textarea = document.querySelector('.composer textarea');
        for (const fill of colours) {
          const transfer = new DataTransfer();
          transfer.items.add(await make(fill));
          textarea.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
          );
          await new Promise((done) => setTimeout(done, 60));
        }
      }, fills);
      await settle();
    },
    /** Paste one arbitrary file, for the formats that must be refused. */
    pasteFile: async ({ name, type, bytes }) => {
      await page.evaluate(
        ({ name, type, bytes }) => {
          const file = new File([new Uint8Array(bytes)], name, { type });
          const transfer = new DataTransfer();
          transfer.items.add(file);
          document
            .querySelector('.composer textarea')
            .dispatchEvent(
              new ClipboardEvent('paste', {
                clipboardData: transfer,
                bubbles: true,
                cancelable: true,
              })
            );
        },
        { name, type, bytes }
      );
      await settle();
    },
    sent: () => page.evaluate(() => window.__toHost.filter((m) => m.type !== 'ready')),
    $$: (selector) =>
      page.evaluate(
        (s) => [...document.querySelectorAll(s)].map((el) => el.textContent.trim()),
        selector
      ),
    count: (selector) => page.evaluate((s) => document.querySelectorAll(s).length, selector),
  };
}

const chosen = scenarios.filter((s) => !filter || s.name.includes(filter));
if (chosen.length === 0) {
  console.error(`No scenario matches "${filter}".`);
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const preview = await startPreview();
const browser = await chromium.launch({ headless: !headed });
const failures = [];
const shots = [];

try {
  for (const theme of themeNames) {
    const variables = THEMES[theme];
    if (!variables) {
      throw new Error(`Unknown theme "${theme}". Try dark, light or both.`);
    }
    for (const scenario of chosen) {
      // A fresh page per scenario: state left behind by the last one is not a
      // starting condition any real session ever has.
      const page = await browser.newPage({ viewport: { width, height: 720 } });
      const problems = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (event) => {
        if (event.type() === 'error') {
          problems.push(event.text());
        }
      });

      await page.goto(preview.url);
      await page.evaluate((vars) => {
        for (const [name, value] of Object.entries(vars)) {
          document.documentElement.style.setProperty(name, value);
        }
        // VS Code paints the webview body itself; without this the page is
        // transparent and every screenshot is taken over white.
        document.body.style.background = 'var(--vscode-editor-background)';
        document.body.style.color = 'var(--vscode-foreground)';
        document.body.style.fontFamily = 'var(--vscode-font-family)';
      }, variables);
      await page.waitForSelector('.app');

      const expect = makeExpect(failures, scenario.name, theme);
      try {
        await scenario.run(toolkit(page, expect));
      } catch (error) {
        failures.push(`${scenario.name}/${theme}: threw - ${error.message}`);
      }

      // Nothing may spill sideways, at any width. Checked for every scenario
      // rather than in one of them: horizontal overflow is a whole-layout
      // failure, and the scenario that introduces it is rarely the one that
      // would have thought to look.
      const spill = await page.evaluate(() => {
        const root = document.documentElement;
        const over = root.scrollWidth - root.clientWidth;
        if (over <= 1) {
          return { over };
        }
        // Name the widest offender: "something overflows" costs an hour of
        // guessing, and the guess is usually wrong.
        let worst = { right: 0, what: '?' };
        for (const element of document.querySelectorAll('*')) {
          const { right, width } = element.getBoundingClientRect();
          if (right > worst.right && width > 0) {
            worst = {
              right: Math.round(right),
              what: `${element.tagName.toLowerCase()}.${element.className || '(no class)'}`,
            };
          }
        }
        return { over, worst, viewport: root.clientWidth };
      });
      if (spill.over > 1) {
        failures.push(
          `${scenario.name}/${theme}: the panel scrolls sideways by ${spill.over}px - ` +
            `widest is ${spill.worst.what} reaching ${spill.worst.right} of ${spill.viewport}`
        );
      }

      // A page error is a failure even when every assertion passed: the panel
      // rendering while throwing is exactly the state that ships broken.
      for (const problem of problems) {
        failures.push(`${scenario.name}/${theme}: console error - ${problem}`);
      }

      // The pointer sits wherever the last click left it, so without this a
      // screenshot catches whatever it is hovering in its hover state - which
      // is not the state anyone is trying to look at.
      await page.mouse.move(0, 0);
      await page.waitForTimeout(80);

      const file = path.join(
        OUT,
        `${scenario.name}-${theme}${width === 900 ? '' : `-${width}`}.png`
      );
      await page.screenshot({ path: file });
      shots.push(path.relative(process.cwd(), file));
      await page.close();
    }
  }
} finally {
  await browser.close();
  await preview.close();
}

const runs = chosen.length * themeNames.length;
console.log(`\n${shots.length} screenshots in .verify/ (${runs} runs over ${themeNames.join(' + ')})`);
for (const shot of shots) {
  console.log(`  ${shot}`);
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:`);
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}
console.log('\nAll assertions passed. Open the screenshots - they are the other half.');
