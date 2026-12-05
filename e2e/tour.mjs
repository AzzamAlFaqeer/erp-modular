import { chromium } from 'playwright-core';
import fs from 'fs';
const BASE = 'https://erp.alazzamdev.com';
const ROLE = process.argv[2] || 'admin', REC = process.env.REC === '1', SEG = process.argv[3] || ROLE;
const api = async (m, path, tok, body) => { const r = await fetch(BASE + '/api' + path, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: body && JSON.stringify(body) }); return r.json(); };
const login = async (role) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${role}@demo.local`, password: 'demo1234' }) })).json()).token;
const tok = await login(ROLE === 'admin' ? 'admin' : ROLE);
const W = 1600, H = 1100;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'], ...(REC ? { recordVideo: { dir: '/tmp/vid/' + SEG, size: { width: W, height: H } } } : {}) });
const p = await ctx.newPage();
const labels = () => p.evaluate(() => [...document.querySelectorAll('flt-semantics')].map(e => ((e.getAttribute('role') || '-') + ':' + (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').slice(0, 50))).filter(x => !x.endsWith(':')));
const wait = (ms = 900) => p.waitForTimeout(ms);
const fails = [];
let skipping = !!process.env.FROM, done = false;
const relog = async () => { if (await p.locator('input[aria-label="كلمة المرور"]').count()) { await p.evaluate(() => document.querySelector('flt-semantics-placeholder')?.click()); if (ROLE !== 'admin') { const f = p.locator('input[aria-label="البريد الإلكتروني"]').first(); await f.focus(); await p.waitForTimeout(400); await p.keyboard.press('Control+A'); await p.keyboard.type(`${ROLE}@demo.local`, { delay: 30 }); } await p.keyboard.press('Tab'); await p.waitForTimeout(500); await p.locator('flt-semantics[role="button"]', { hasText: 'تسجيل الدخول' }).first().click(); await p.waitForTimeout(3500); console.log('   (re-logged in)'); } };
const S = async (name, fn) => { if (done === true) return; const last = name === process.env.TO; if (skipping) { if (name === process.env.FROM) skipping = false; else return; } await relog(); try { await fn(); console.log('OK   ' + name); if (last) done = true; } catch (e) { if (last) done = true; fails.push(name); console.log('FAIL ' + name + ': ' + String(e.message).split('\n')[0]); await p.screenshot({ path: `/tmp/shots/fail-${fails.length}.png` }); console.log('   buttons: ' + (await labels()).filter(x => /^(button|menuitem)/.test(x)).slice(26).join(' | ').slice(0, 500)); console.log('   inputs: ' + (await p.evaluate(() => [...document.querySelectorAll('input,textarea')].map(i => i.getAttribute('aria-label')).filter(Boolean).join(' | ')))); await wait(300); } };
const click = async (text, role = 'button', exact = false) => { await p.locator(`flt-semantics[role="${role}"]`, { hasText: exact ? new RegExp('^' + text + '$') : text }).first().click({ timeout: 6000 }); await wait(); };
const go = (m) => click(m);
const fill = async (label, v) => { const f = p.locator(`input[aria-label^="${label}"], textarea[aria-label^="${label}"]`).first(); await f.focus({ timeout: 6000 }); await wait(350); await p.keyboard.press('Control+A'); await p.keyboard.type(String(v), { delay: 40 }); await wait(250); };
const pick = async (btn, opt) => { await click(btn); const el = p.locator(`flt-semantics[role="menuitem"][aria-label*="${opt}"]`).first(); const bb = await el.boundingBox({ timeout: 6000 }); await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await wait(); };
const row = async (text) => { await p.locator('flt-semantics[role="row"]', { hasText: text }).first().click({ timeout: 6000 }); await wait(1200); };
const note = async (t) => { await p.evaluate((t) => { let d = document.getElementById('__note'); if (!d) { d = document.createElement('div'); d.id = '__note'; d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:99999;background:#0b5d53;color:#fff;padding:8px 22px;border-radius:20px;font:600 20px sans-serif;direction:rtl;pointer-events:none;box-shadow:0 2px 8px #0005'; document.body.appendChild(d); } d.textContent = t; }, t); await wait(500); };
const J = (o) => JSON.stringify(o);

await p.goto(BASE + '/', { waitUntil: 'load' }); await wait(4000);
await p.evaluate(() => document.querySelector('flt-semantics-placeholder')?.click()); await wait(1000);
if (ROLE !== 'admin') { const f = p.locator('input[aria-label="البريد الإلكتروني"]').first(); await f.focus(); await wait(400); await p.keyboard.press('Control+A'); await p.keyboard.type(`${ROLE}@demo.local`, { delay: 40 }); }
await p.keyboard.press('Tab'); await wait(600);
await click('تسجيل الدخول'); await wait(3500);
const L = (s) => console.log('   ' + s);

if (ROLE === 'admin') {
  await note('لوحة التحكم: مؤشرات مجمّعة حسب الوحدة'); await wait(2500);
  await S('contact', async () => { await note('العملاء: إضافة جهة اتصال'); await go('جهات الاتصال'); await click('جديد'); await fill('الاسم', 'مؤسسة النخبة التجارية'); await fill('الجوال', '0551234567'); await click('حفظ'); await wait(1500); });
  await S('deal', async () => { await note('الصفقات'); await go('الصفقات'); await wait(1500); });
  await S('employee', async () => { await note('الموارد البشرية: موظف جديد'); await go('الموظفون'); await click('جديد'); await fill('الاسم', 'سلمان الحربي'); await fill('المسمى', 'مندوب مبيعات'); await fill('الراتب الشهري', '7000'); await click('حفظ'); await wait(1500); });
  await S('leave', async () => { await note('الإجازات'); await go('الإجازات'); await wait(1500); });
  await S('payroll', async () => { await note('الرواتب'); await go('الرواتب'); await wait(1500); L((await labels()).filter(x => x.startsWith('button')).slice(28).join('|').slice(0, 300)); await click('تشغيل الرواتب'); await wait(1500); L('inputs: ' + (await p.evaluate(() => [...document.querySelectorAll('input')].map(i => i.getAttribute('aria-label')).join('|')))); await fill('الفترة', '2026-12'); await click('تشغيل', 'button', true); await wait(2000); });
  await S('product', async () => { await note('المخزون: منتج جديد'); await go('المنتجات'); await click('جديد'); await fill('رمز المنتج', 'USB-050'); await fill('الاسم', 'USB-C Cable'); await fill('سعر البيع', '25'); await fill('التكلفة', '12'); await click('حفظ'); await wait(1500); });
  await S('adjust', async () => { await note('تسوية المخزون'); await go('المنتجات'); await click('تسوية المخزون'); await wait(1000); L((await labels()).filter(x => /^(button|menuitem)/.test(x)).slice(-8).join('|')); await p.keyboard.press('Escape'); await wait(500); });
  await S('transfer', async () => { await note('تحويل بين المستودعات'); await go('المخزون حسب المستودع'); await click('تحويل بين المستودعات'); await pick('المنتج', 'Wireless Mouse'); await pick('من مستودع', 'Main'); await pick('إلى مستودع', 'Jeddah'); await fill('الكمية', '5'); await click('تحويل', 'button', true); await wait(1800); });
  await S('so-new', async () => { await note('المبيعات: أمر بيع جديد'); await go('أوامر البيع'); await click('جديد'); await pick('العميل *', 'Khalid'); await click('إضافة بند'); await pick('المنتج *', 'Wireless Mouse'); await fill('الكمية', '3'); await click('حفظ'); await wait(1800); });
  await S('so-confirm', async () => { await note('تأكيد أمر البيع: فاتورة + خصم مخزون + قيود'); await go('أوامر البيع'); await row('SO-0003'); L((await labels()).filter(x => x.startsWith('button')).slice(28).join('|').slice(0, 300)); await click('تأكيد'); await wait(2000); });
  await S('invoices', async () => { await note('الفواتير'); await go('الفواتير'); await wait(1500); });
  await S('pay', async () => { await note('تسجيل دفعة'); await row('INV-0002'); await click('تسجيل دفعة'); await p.keyboard.type('100'); await click('تأكيد'); await wait(2000); });
  await S('print', async () => { await note('طباعة الفاتورة مع رمز ZATCA'); ctx.once('page', (w) => setTimeout(() => w.close().catch(() => {}), 4000)); await click('طباعة / PDF'); await wait(5000); });
  await S('return', async () => { await note('مرتجع مبيعات'); await go('مرتجعات المبيعات'); await click('جديد'); await pick('أمر البيع *', 'SO-0003'); await click('إضافة بند'); await pick('المنتج *', 'Wireless Mouse'); await fill('الكمية', '1'); await fill('السبب', 'عيب في المنتج'); await click('حفظ'); await wait(2000); });
  await S('vendor', async () => { await note('الموردون'); await go('الموردون'); await click('جديد'); await fill('الاسم', 'مؤسسة الرياض للتوريد'); await click('حفظ'); await wait(1500); });
  await S('po', async () => { await note('المشتريات: أمر شراء جديد'); await go('أوامر الشراء'); await click('جديد'); await pick('المورّد *', 'Gulf'); await click('إضافة بند'); await pick('المنتج *', 'Business Laptop'); await fill('الكمية', '4'); await fill('سعر الوحدة', '2800'); await click('حفظ'); await wait(1800); });
  await S('po-approve', async () => { await note('قاعدة موافقة: الطلبات الكبيرة تحتاج اعتماداً'); await go('أوامر الشراء'); await row('PO-0002'); L((await labels()).filter(x => x.startsWith('button')).slice(28).join('|').slice(0, 300)); await click('موافقة', 'button', true); await wait(1500); L((await labels()).filter(x => x.startsWith('button')).slice(28).join('|').slice(0, 200)); await click('إرسال الطلب'); await wait(2000); });
  await S('po-receive', async () => { await note('استلام البضاعة: مخزون + فاتورة مورد'); if (!(await p.locator('flt-semantics[role="button"]', { hasText: 'استلام البضاعة' }).count())) { await go('أوامر الشراء'); await row('PO-0002'); } await click('استلام البضاعة'); await wait(1500); L((await labels()).filter(x => /^(button)/.test(x)).slice(28).join('|').slice(0, 200)); await wait(1500); });
  await S('rules', async () => { await note('قواعد الموافقة قابلة للتعديل'); await go('قواعد الموافقة'); await wait(1800); });
  await S('scan', async () => { await note('الذكاء الاصطناعي: مسح إيصال شراء'); await go('مسح إيصال'); const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 20000 }), p.locator('flt-semantics[role="button"]', { hasText: 'اختر صورة الإيصال' }).first().click()]); await fc.setFiles('/downloads/image-1901e121.jpg'); for (let i = 0; i < 40; i++) { await wait(2000); if ((await labels()).some(x => x.includes('فحص المجاميع'))) break; } await wait(2500); await click('فحص المجاميع'); await note('الفحص يكشف اختلافات المجاميع'); await wait(3000); });
  await S('scan-fix', async () => { await note('المراجعة والتصحيح ثم التأكيد'); const set = async (label, i, v) => { const f = p.locator(`input[aria-label="${label}"]`).nth(i); try { await f.focus({ timeout: 5000 }); } catch (e) { console.log('   no field ' + label + ' #' + i); return; } await wait(350); await p.keyboard.press('Control+A'); await p.keyboard.type(String(v), { delay: 30 }); }; await set('المورّد', 0, 'شركة بساتين الغذاء للتجارة'); await set('رقم الفاتورة', 0, '263970400164972'); await set('إجمالي البند', 6, '9.89'); await set('سعر الوحدة', 6, '9.89'); await set('إجمالي البند', 9, '4.89'); await set('سعر الوحدة', 9, '0.98'); await set('إجمالي البند', 10, '9.95'); await set('سعر الوحدة', 10, '9.95'); await click('فحص المجاميع'); await wait(2500); await click('تأكيد وإنشاء الفاتورة'); await wait(4000); });
  await S('receipts', async () => { await note('إيصالات الشراء المؤكدة'); await go('إيصالات الشراء'); await wait(1500); });
  await S('fx', async () => { await note('عملات متعددة: فاتورة مورد بالدولار'); await go('العملات وأسعار الصرف'); await wait(1500); await go('فواتير بعملة أجنبية'); await click('جديد'); await pick('النوع', 'فاتورة مورّد').catch(() => {}); await fill('الطرف', 'Acme Supplies US'); await fill('العملة', 'USD'); await fill('المبلغ قبل الضريبة', '1000'); await fill('الضريبة %', '0'); await click('حفظ'); await wait(2500); });
  await S('rate', async () => { await note('تحديث سعر الصرف'); await go('العملات وأسعار الصرف'); await row('EUR'); await click('تعديل'); await fill('السعر', '4.1'); await click('حفظ'); await wait(1800); });
  await S('journal', async () => { await note('قيود اليومية'); await go('قيود اليومية'); await wait(1500); await row('Vendor bill'); await wait(1500); });
  await S('accounts', async () => { await note('دليل الحسابات'); await go('دليل الحسابات'); await wait(1500); });
  await S('reports', async () => { await note('ميزان المراجعة وقائمة الدخل والميزانية'); await go('التقارير'); await wait(2500); await p.mouse.wheel(0, 700); await wait(1500); });
  await S('audit', async () => { await note('سجل التغييرات: من غيّر ماذا ومتى'); await go('سجل التغييرات'); await wait(2500); });
  await S('dash2', async () => { await note('لوحة التحكم بعد العمليات'); await go('لوحة التحكم'); await wait(3500); });
}
if (ROLE === 'sales') { await note('دور المبيعات: قائمة محدودة حسب الصلاحية'); await wait(3000); await S('s1', async () => { await go('أوامر البيع'); await wait(2000); await go('جهات الاتصال'); await wait(2000); }); }
if (ROLE === 'warehouse') { await note('دور المستودع: المخزون والمشتريات فقط'); await wait(3000); await S('w1', async () => { await go('المخزون حسب المستودع'); await wait(2000); await go('أوامر الشراء'); await wait(2000); }); }
console.log('FAILS: ' + J(fails));
await ctx.close(); await b.close();
