// A scratch probe: opens a scene at a size, runs a snippet in the page, prints the JSON it returns.
//   node scripts/toast-check/probe.mjs <scene> <WxH> <phone 0|1> "<js expression returning JSON>"
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const [scene, size, phone, arg] = process.argv.slice(2);
// The snippet, or the path of a file that holds it.
const code = (arg ?? '').endsWith('.js') ? readFileSync(arg, 'utf8') : arg;
const [w, h] = (size ?? '390x844').split('x').map(Number);
const { child, url } = await startVite();
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 2,
    hasTouch: phone === '1',
    isMobile: phone === '1',
  });
  const page = await ctx.newPage();
  await page.goto(`${url}?scene=${scene}&phone=${phone}`);
  await page.waitForSelector('#layer', { state: 'attached' });
  const gotIt = page.getByRole('button', { name: 'Entendido' });
  if (await gotIt.isVisible({ timeout: 1000 }).catch(() => false)) await gotIt.click();
  await page.waitForTimeout(1500);
  console.log(JSON.stringify(await page.evaluate(code), null, 1));
  await page.screenshot({ path: process.env.PROBE_SHOT ?? 'probe.png' });
} finally {
  await browser.close();
  child.kill();
}
