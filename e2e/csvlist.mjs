import { open, labels, tap } from './lib.mjs';
const [role, list] = process.argv.slice(2);
const { b, p } = await open(role);
await tap(p, list, 'button');
await p.screenshot({ path: `/tmp/shots/${role}-list-${list}.png` });
const imp = (await labels(p)).some(x => x === 'button:استيراد CSV');
await tap(p, 'نسخ كـ CSV', 'button');
const clip = await p.evaluate(() => navigator.clipboard.readText());
console.log(`[${role}] ${list}: copy button ok, clipboard=${JSON.stringify(clip.slice(0, 50))}, import button=${imp}`);
if (imp) { await tap(p, 'استيراد CSV', 'button'); await p.screenshot({ path: `/tmp/shots/${role}-csv-dialog-${list}.png` }); }
await b.close();
