/**
 * The two buttons at the top of the README: where to install Chatty from.
 *
 *   node scripts/make-buttons.mjs    writes public/install-vscode.png and public/install-open-vsx.png
 *
 * PNG, because the Marketplace takes no SVG in a README, and at three times the
 * size it is shown at, so it stays sharp on any screen. The corners are clear:
 * the page behind them is white in one theme and near black in the other.
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const icon = readFileSync(path.join(ROOT, 'media', 'icon-color.svg'), 'utf8').replace(/fill="#FF9A8B"/, 'fill="currentColor"');

const BUTTONS = [
  { file: 'install-vscode', small: 'Free on the Marketplace', big: 'Install in VS Code', look: 'background: #ff9a8b; color: #2b1310; border-color: #ff9a8b' },
  { file: 'install-open-vsx', small: 'Cursor, Windsurf, VSCodium', big: 'Get it on Open VSX', look: 'background: #2b1310; color: #ff9a8b; border-color: #ff9a8b' },
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 3, viewport: { width: 800, height: 200 } });
  await page.setContent(`<style>
    body { margin: 20px; background: transparent; display: flex; gap: 20px; }
    div { box-sizing: border-box; display: flex; align-items: center; gap: 14px; height: 68px; padding: 0 24px 0 18px; border: 2px solid; border-radius: 16px;
      font-family: 'Segoe UI Variable Display', 'SF Pro Display', 'Segoe UI', system-ui, sans-serif; white-space: nowrap; }
    svg { width: 42px; height: 42px; }
    small { display: block; font-size: 13px; line-height: 16px; font-weight: 600; opacity: 0.8; }
    b { display: block; font-size: 24px; line-height: 27px; font-weight: 700; letter-spacing: -0.02em; }
  </style>${BUTTONS.map(({ file, small, big, look }) => `<div id="${file}" style="${look}">${icon}<span><small>${small}</small><b>${big}</b></span></div>`).join('')}`);
  for (const { file } of BUTTONS) {
    await page.locator(`#${file}`).screenshot({ path: path.join(ROOT, 'public', `${file}.png`), omitBackground: true });
  }
} finally {
  await browser.close();
}
console.log(BUTTONS.map(({ file }) => `public/${file}.png`).join(', '));
