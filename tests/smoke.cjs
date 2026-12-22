const { chromium }=require('playwright');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
 const web=path.resolve(__dirname,'../web');
 const server=http.createServer((req,res)=>{let f=path.join(web,req.url==='/'?'index.html':req.url);try{res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(f));}catch{res.statusCode=404;res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.locator('#player').selectOption('Dabrucs');await page.locator('#demoBtn').click();
 assert.equal(await page.locator('#gold').textContent(),'200');
 await page.screenshot({path:'/tmp/cornolandia-mobile.png',fullPage:true});
 await page.locator('#buildings [data-build="barracks"]').click();await page.locator('#doUpgrade').click();
 assert.equal(await page.locator('#gold').textContent(),'100');assert.match(await page.locator('#capacity').textContent(),/12/);
 await page.locator('[data-page="attack"]').click();assert.equal(await page.locator('.rival').count(),5);
 for(let i=0;i<6;i++)await page.locator('[data-unit="giants"][data-delta="1"]').click();
 assert.equal(await page.locator('#slots').textContent(),'12/12 vagas');assert.equal(await page.locator('[data-unit="archers"][data-delta="1"]').isDisabled(),true);
 await page.locator('#attackBtn').click();await page.locator('dialog').waitFor();assert.match(await page.locator('dialog').textContent(),/Ouro roubado/);await page.locator('#closeDialog').click();
 await page.locator('[data-page="history"]').click();assert.equal(await page.locator('#historyList .row').count(),1);
 await page.locator('[data-page="ranking"]').click();assert.equal(await page.locator('#leaderboard .row').count(),6);
 await page.locator('#theme').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 await page.locator('#account').click();await page.locator('#logout').click();await page.locator('#demoBtn').click();
 await page.locator('[data-page="history"]').click();assert.equal(await page.locator('#historyList .row').count(),1);
 assert.deepEqual(errors,[]);console.log('PASSOU: login demo, ouro, quartel, capacidade, defesa/ataque, histórico, ranking, tema e persistência.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
