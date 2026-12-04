import { open, labels, tap } from './lib.mjs';
const { b, p } = await open('admin');
console.log((await labels(p)).filter(x => x.startsWith('button:')).join(' | '));
await b.close();
