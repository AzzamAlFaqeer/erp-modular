import { chromium } from 'playwright-core';
const T = (await (await fetch('https://erp.alazzamdev.com/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'accountant@demo.local',password:'demo1234'})})).json()).token;
const inv = (await (await fetch('https://erp.alazzamdev.com/api/accounting/invoices?limit=1',{headers:{authorization:'Bearer '+T}})).json()).items[0];
const r = await (await fetch(`https://erp.alazzamdev.com/api/accounting/invoices/${inv.id}/print`,{headers:{authorization:'Bearer '+T}})).json();
const b = await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const p = await b.newPage({viewport:{width:600,height:400}, deviceScaleFactor:3}); await p.setContent(r.html);
await p.locator('.qr svg').screenshot({path:'/tmp/shots/qr-only.png'}); await b.close();
console.log(JSON.stringify({number:inv.number,date:inv.date,total:inv.total,tax:inv.tax}));
