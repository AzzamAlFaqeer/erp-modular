import { open, labels, tap } from './lib.mjs';
const role = process.argv[2] || 'warehouse';
const { b, p } = await open(role);
await p.setViewportSize({ width: 1500, height: 1500 }); await p.waitForTimeout(1500);
const m = (await labels(p)).filter(x => x.startsWith('button:')).map(x => x.slice(7));
console.log('menu has scan:', m.some(x => x.includes('مسح إيصال')));
await tap(p, 'مسح إيصال', 'button');
await p.screenshot({ path: '/tmp/shots/r6-scan-empty.png' });
const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 20000 }), p.locator('flt-semantics[role="button"]', { hasText: 'اختر صورة الإيصال' }).first().click()]);
await fc.setFiles('/downloads/image-1901e121.jpg');
for (let i = 0; i < 40; i++) { await p.waitForTimeout(2000); if ((await labels(p)).some(x => x.includes('فحص المجاميع'))) break; }
await p.waitForTimeout(1500);
await p.screenshot({ path: '/tmp/shots/r6-scan-review.png' });
console.log((await labels(p)).filter(x => /AI:|قرأها|Read by/.test(x)).slice(0, 3));
await b.close();
