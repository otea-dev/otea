// Launches Chromium for the browser tests. The browser Playwright asks for is used when it is
// installed (`npx playwright install chromium`, what CI does). On a machine that only has an older
// one in Playwright's cache, the newest cached Chromium is used instead, or the one named by
// OTEA_CHROMIUM.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

function cachedChromium() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(process.env.LOCALAPPDATA ?? '', 'ms-playwright'),
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
  ].filter(Boolean);
  const exes = [
    'chrome-win64/chrome.exe',
    'chrome-win/chrome.exe',
    'chrome-linux64/chrome',
    'chrome-linux/chrome',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  ];
  const found = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const dir of readdirSync(root).filter((d) => /^chromium-\d+$/.test(d))) {
      for (const exe of exes) {
        const path = join(root, dir, exe);
        if (existsSync(path)) found.push({ build: Number(dir.slice(9)), path });
      }
    }
  }
  return found.sort((a, b) => b.build - a.build)[0]?.path;
}

export async function launch(options = {}) {
  if (process.env.OTEA_CHROMIUM) {
    console.warn(`browser: using OTEA_CHROMIUM at ${process.env.OTEA_CHROMIUM}`);
    return chromium.launch({ ...options, executablePath: process.env.OTEA_CHROMIUM });
  }
  try {
    return await chromium.launch(options);
  } catch (err) {
    const path = cachedChromium();
    if (!path) throw err;
    console.warn(
      `browser: Playwright's own Chromium is not installed; using the cached one at ${path}`,
    );
    return chromium.launch({ ...options, executablePath: path });
  }
}
