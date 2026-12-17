// Browser smoke checks. All remote requests are intercepted; no provider credentials or real trades.
const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
const root=process.cwd();
const server=http.createServer((req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname;
 const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return}
 res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true});
 try{
  for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
   const context=await browser.newContext({viewport,serviceWorkers:'block'});
   const page=await context.newPage(),actions=[],errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.on('dialog',d=>d.dismiss());
   await page.route('**/*',async route=>{
    const req=route.request(),url=req.url();
    if(url.startsWith(origin+'/'))return route.continue();
    if(url==='https://trader-prep-autopilot.alexmkennell.workers.dev/desk'){
     const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'};
     if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
     const action=JSON.parse(req.postData()||'{}').action;actions.push(action);
     if(!['status','decisions','labReplay','labForward'].includes(action))return route.fulfill({status:403,headers,json:{error:'Test disallows trading actions'}});
     const now=Date.now();
     const body=action==='status'?{deskVersion:71,strategyVersion:1,recoveryVersion:1,monitorVersion:1,guardVersion:1,fractionalVersion:1,enabled:true,accountIdStatus:'matched',paperAccountId:'12345678-1234-1234-1234-123456789abc',accountAsOf:now,monitor:{at:now},market:{open:true,at:now,next:now+3600000},risk:{dailyBuyMax:250,dailyLossMax:25},riskUsed:0,lossUsed:0,equity:100000.49,cash:100000.49,power:200000.98,day:.46,positions:[],orders:[],journalRealized:{count:0,pnl:0}}:action==='decisions'?{start:'2026-12-17',end:'2026-12-18',summary:{n:0},groups:[],rows:[],page:0}:{warning:'No fixture results',labels:['Start'],books:[],gaps:0,updated:now};
     return route.fulfill({status:200,headers,json:body});
    }
    return route.abort();
   });
   await page.goto(origin+'/#paper',{waitUntil:'domcontentloaded'});
   const desk=page.frameLocator('#deskFrame');
   await desk.locator('#login').waitFor({state:'visible'});
   await desk.locator('#pass').fill('mock-desk-passcode-for-browser-smoke-test-only');
   await desk.locator('#unlock').click();
   await desk.locator('#balance').waitFor({state:'visible'});
   assert.match(await desk.locator('#deskBuild').innerText(),/UI v72.*Engine v71/);
   assert.equal(await desk.locator('#demoBanner').isVisible(),false);
   await page.locator('[data-page="journal"]').click();
   await desk.locator('#historyModal').waitFor({state:'visible'});
   await desk.locator('#jResults').waitFor({state:'visible'});
   assert.equal(await desk.locator('#stop').isVisible(),true);
   await page.locator('[data-page="settings"]').click();
   await desk.locator('#settingsPage').waitFor({state:'visible'});
   assert.match(await desk.locator('#connectionSummary').innerText(),/UUID verified/);
   await page.locator('[data-page="autopilot"]').click();
   await desk.locator('#balance').waitFor({state:'visible'});
   assert.equal(await desk.locator('#login').isVisible(),false);
   assert.equal(await page.locator('#deskFrame').count(),1);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   fs.mkdirSync('test-screenshots',{recursive:true});await page.screenshot({path:'test-screenshots/autopilot-'+viewport.width+'.png'});
   await page.locator('[data-page="markets"]').click();
   await page.locator('#deskFrame').waitFor({state:'detached'});
   await page.locator('.market-page-heading').waitFor({state:'visible'});
   await page.screenshot({path:'test-screenshots/markets-'+viewport.width+'.png'});
   assert.ok(actions.includes('status')&&actions.includes('decisions'));
   assert.ok(actions.every(a=>['status','decisions','labReplay','labForward'].includes(a)));
   assert.deepEqual(errors,[]);
   await context.close();console.log('Browser smoke passed: '+viewport.width+'px');
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
