// Invented app screens to attach: a phone checkout, a long order page and a desktop table.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const base = `<style>
  *{box-sizing:border-box;margin:0;font-family:'Segoe UI',system-ui,sans-serif}
  body{background:#f3f4f6;color:#111827}
  header{background:#0f766e;color:#fff;padding:14px 16px;font-size:18px;font-weight:600}
  .card{background:#fff;margin:12px;padding:14px;border-radius:10px;border:1px solid #e5e7eb}
  .row{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #f0f1f3;font-size:14px}
  h2{font-size:15px;margin-bottom:8px}
  .field{border:1px solid #d1d5db;border-radius:8px;padding:10px;margin-bottom:8px;color:#6b7280;font-size:14px}
  .btn{display:block;background:#0f766e;color:#fff;text-align:center;border-radius:8px;padding:13px;font-weight:600;font-size:15px}
  .clip{width:118%;white-space:nowrap}
  .dim{color:#6b7280;font-size:13px}
</style>`;

const item = (name, price) => `<div class="row"><span>${name}</span><b>${price}</b></div>`;

const checkout = `${base}<header>Harbor Goods</header>
<div class="card"><h2>Your order</h2>${item('Enamel mug', '$14.00')}${item('Canvas tote', '$22.00')}${item('Shipping', '$6.50')}
<div class="row"><span>Total</span><b>$24.50</b></div></div>
<div class="card"><h2>Delivery</h2><div class="field">Full name</div><div class="field">Street and number</div><div class="field">Postcode</div></div>
<div class="card" style="overflow:hidden"><a class="btn clip">Pay now and get an email receipt</a><p class="dim" style="margin-top:8px">You can cancel within 24 hours.</p></div>`;

const long = `${base}<header>Order history</header>${Array.from(
  { length: 22 },
  (_, i) =>
    `<div class="card"><h2>Order #${1040 - i}</h2>${item('Placed', `Nov ${28 - i}`)}${item('Items', (i % 3) + 1)}${item('Status', i === 14 ? 'NaN' : 'Delivered')}</div>`,
).join('')}`;

export async function drawSamples(out) {
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const shoot = async (html, name) => {
      const page = await browser.newPage({
        viewport: { width: 390, height: 780 },
        deviceScaleFactor: 2,
      });
      await page.setContent(html);
      await page.screenshot({ path: join(out, name), fullPage: true });
      await page.close();
    };
    await shoot(checkout, 'checkout.png');
    await shoot(long, 'order-history.png');
  } finally {
    await browser.close();
  }
}
