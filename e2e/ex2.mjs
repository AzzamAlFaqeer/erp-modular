import { open, labels } from './lib.mjs';
const { b, p } = await open(process.argv[2] || 'admin');
console.log((await labels(p)).join('\n'));
await p.screenshot({ path: '/tmp/home.png' });
await b.close();
