import { open, labels, tap } from './lib.mjs';
const { b, p } = await open('admin');
await tap(p, 'جهات الاتصال', 'button');
await tap(p, 'جديد', 'button');
console.log((await labels(p)).slice(-25).join('\n'));
console.log(await p.evaluate(()=>[...document.querySelectorAll('flt-semantics')].filter(e=>e.querySelector('input,textarea')||e.tagName).slice(0,0).length));
console.log(await p.evaluate(()=>[...document.querySelectorAll('input,textarea')].map(e=>e.outerHTML.slice(0,150)).join('\n')));
await p.screenshot({ path: '/tmp/form.png' });
await b.close();
