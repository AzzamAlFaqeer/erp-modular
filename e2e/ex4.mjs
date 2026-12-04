import { open, labels, tap } from './lib.mjs';
const { b, p } = await open('admin');
await tap(p, 'الفواتير', 'button');
console.log((await labels(p)).filter(x=>!x.startsWith('button:')).slice(-12).join('\n'));
await b.close();
