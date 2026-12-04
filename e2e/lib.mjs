import { chromium } from 'playwright-core';
export async function open(role) {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] }); const p = await ctx.newPage();
  await p.goto('https://erp.alazzamdev.com/', { waitUntil: 'load' });
  await p.waitForTimeout(4000);
  await p.evaluate(() => document.querySelector('flt-semantics-placeholder')?.click());
  await p.waitForTimeout(1000);
  if (role !== 'admin') {
    // email field is the first text field: tap, select all, type
    const f = p.locator('input[aria-label="البريد الإلكتروني"]').first();
    await f.focus(); await p.keyboard.press('Control+A'); await p.keyboard.type(`${role}@demo.local`);
  }
  await p.keyboard.press('Tab'); 
  await p.locator('flt-semantics[role="button"]', { hasText: 'تسجيل الدخول' }).first().click();
  await p.waitForTimeout(3000);
  return { b, p };
}
export const labels = (p) => p.evaluate(() => [...document.querySelectorAll('flt-semantics')].map(e => ((e.getAttribute('role')||'-')+':'+(e.getAttribute('aria-label')||e.textContent||'').replace(/\s+/g,' ').slice(0,60))).filter(x=>!x.endsWith(':')));
export const tap = async (p, text, role) => { await p.locator(role ? `flt-semantics[role="${role}"]` : 'flt-semantics', { hasText: text }).first().click(); await p.waitForTimeout(1500); };
