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
   let fixture='idle',acceptDialog=false,dialogs=0,quotedSpec=null;
   page.on('pageerror',e=>errors.push(e.message));
   page.on('dialog',d=>{dialogs++;return acceptDialog?d.accept():d.dismiss()});
   await page.route('**/*',async route=>{
    const req=route.request(),url=req.url();
    if(url.startsWith(origin+'/')&&/\/(?:theme|style)\.css(?:\?|$)/.test(url))return route.abort(); // Simulate a stale or unavailable external stylesheet.
    if(url.startsWith(origin+'/'))return route.continue();
    if(url==='https://trader-prep-autopilot.alexmkennell.workers.dev/desk'){
     const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'};
     if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
     const request=JSON.parse(req.postData()||'{}'),action=request.action;actions.push(action);
     if(!['status','decisions','labReplay','labForward','futuresStatus','futuresQuote','futuresReplay'].includes(action))return route.fulfill({status:403,headers,json:{error:'Test disallows trading actions'}});
     const now=Date.now();
     let body=action==='status'?{deskVersion:71,strategyVersion:1,recoveryVersion:1,monitorVersion:1,guardVersion:1,fractionalVersion:1,enabled:true,accountIdStatus:'matched',paperAccountId:'12345678-1234-1234-1234-123456789abc',accountAsOf:now,monitor:{at:now},market:{open:true,at:now,next:now+3600000},risk:{dailyBuyMax:250,dailyLossMax:25},riskUsed:0,lossUsed:0,equity:100000.49,cash:100000.49,power:200000.98,day:.46,positions:[],orders:[],journalRealized:{count:0,pnl:0}}:action==='decisions'?{start:'2026-12-17',end:'2026-12-18',summary:{n:0},groups:[],rows:[],page:0}:{warning:'No fixture results',labels:['Start'],books:[],gaps:0,updated:now};
     if(action==='futuresStatus')body={futuresVersion:1,comparisonVersion:1,configured:true,estimatedReserved:0,downloads:0};
     if(action==='futuresQuote'){quotedSpec={product:request.product,start:request.start,end:request.end};body={futuresVersion:1,comparisonVersion:1,quote:{id:'mock-quote',spec:quotedSpec,cost:.02,expires:now+120000},estimatedReserved:0,downloads:0}}
     if(action==='futuresReplay'){assert.equal(request.confirm,true);assert.equal(request.id,'mock-quote');body={futuresVersion:1,comparisonVersion:1,spec:quotedSpec,estimate:.02,estimatedReserved:.02,downloads:1,missingEdges:0,result:{source:'databento',product:quotedSpec.product,instrumentId:12,capital:500,netPnl:10,endingEquity:510,maxDrawdown:5,trades:[{side:'long',reason:'target',pnl:10,entryTime:quotedSpec.start,exitBar:quotedSpec.end,entryPrice:7000,exitPrice:7002,maxAdverseDollars:5}],equity:[{value:500},{value:495},{value:510}],fees:2,winRate:1,syntheticMinutes:0,baselinePnl:0}}}
     if(action==='futuresReplay'){body.comparison={comparisonVersion:1,portfolios:['sma','ema','vwap','breakout','momentum','adaptive'].map((id,i)=>({...body.result,id,name:id.toUpperCase(),description:'Mock rule',netPnl:10-i,endingEquity:510-i}))}}
     if(action==='status'&&fixture!=='idle'){
      const position={symbol:'NVDA',side:'long',qty:.25,entry:100,last:100.4,pnl:.1};
      if(fixture==='active')Object.assign(body,{auto:{symbol:'NVDA',budget:25,until:now+1800000,holdUntil:now+1800000},positions:[position],protection:{bought:true,stop:'new',floor:99,entry:100,high:100.4,stamp:now,dip:{worst:.05,drawdown:.1}},monitor:{at:now,protection:{stop:'new',floor:99}}});
      if(fixture==='recovery')Object.assign(body,{pending:'tpd-example',recovery:{ref:'tpd-example',checks:3},warning:'Order unconfirmed'});
      if(fixture==='late')Object.assign(body,{positions:[position],lateWatchCount:1,lateAlert:['tpd-example'],warning:'URGENT · Previously absent order appeared. Check Alpaca; new entries locked.'});
     }
     return route.fulfill({status:200,headers,json:body});
    }
    return route.abort();
   });
   await page.goto(origin+'/#paper',{waitUntil:'domcontentloaded'});
   const desk=page.frameLocator('#deskFrame');
   await desk.locator('#login').waitFor({state:'visible'});
   assert.equal(await desk.locator('#refresh').isVisible(),false);
   await desk.locator('#pass').fill('mock-desk-passcode-for-browser-smoke-test-only');
   await desk.locator('#unlock').click();
   await desk.locator('#balance').waitFor({state:'visible'});
   assert.match(await desk.locator('#deskBuild').textContent(),/UI v74\.0.*Engine v71/);
   assert.equal(await desk.locator('#deskBuild').isVisible(),false);
   assert.equal(await page.locator('#appVersion').innerText(),'v74.0');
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
   await page.locator('#deskFrame').waitFor({state:'hidden'});
   assert.equal(await page.locator('#deskFrame').count(),1);
   await page.locator('.market-page-heading').waitFor({state:'visible'});
   const nav=page.locator('#workspaceNav'),icon=nav.locator('svg').first();
   assert.equal(await nav.evaluate(el=>getComputedStyle(el).position),'fixed');
   const box=await icon.boundingBox();assert.ok(box.width<=24&&box.height<=24,'Workspace icons must stay small without external CSS');
   assert.equal(await page.locator('#nav-settings').isVisible(),false);
   for(const pill of await page.locator('.seg > button.segbtn[data-tf]').all()){
    const centered=await pill.evaluate(el=>{
     const range=document.createRange();range.selectNodeContents(el);
     const text=range.getBoundingClientRect(),box=el.getBoundingClientRect(),style=getComputedStyle(el);
     return {dx:Math.abs((text.left+text.right-box.left-box.right)/2),dy:Math.abs((text.top+text.bottom-box.top-box.bottom)/2),align:style.alignItems,justify:style.justifyContent};
    });
    assert.equal(centered.align,'center');assert.equal(centered.justify,'center');
    assert.ok(centered.dx<=2&&centered.dy<=3,'Timeframe label not centered: '+JSON.stringify(centered));
   }


   await page.screenshot({path:'test-screenshots/markets-'+viewport.width+'.png'});
   await page.locator('[data-page="autopilot"]').click();await desk.locator('#balance').waitFor({state:'visible'});
   assert.equal(await desk.locator('#login').isVisible(),false);
   const refresh=async state=>{fixture=state;const response=page.waitForResponse(r=>r.url().endsWith('/desk')&&r.request().method()==='POST'&&JSON.parse(r.request().postData()).action==='status');await desk.locator('#refresh').click();await response;await desk.locator('#refresh').waitFor({state:'visible'});};
   await refresh('active');await desk.locator('#guardTitle').filter({hasText:'DAY stop on file'}).waitFor();
   assert.match(await desk.locator('#positions').innerText(),/NVDA/);
   assert.doesNotMatch(await desk.locator('#guardText').innerText(),/Cost —|Low value —/);
   assert.ok((await desk.locator('#stop').boundingBox()).height>=44);
   assert.ok((await desk.locator('#guardTitle').boundingBox()).y<viewport.height-80);
   await page.screenshot({path:'test-screenshots/active-'+viewport.width+'.png'});
   await page.locator('[data-page="settings"]').click();await desk.locator('#settingsPage').waitFor({state:'visible'});
   assert.equal(await desk.locator('#practice').isDisabled(),true);assert.equal(await desk.locator('#disconnectAccount').isDisabled(),true);
   await page.locator('[data-page="markets"]').click();await page.waitForFunction(()=>location.hash==='#settings');
   acceptDialog=true;await page.locator('[data-page="markets"]').click();await page.locator('#deskReturn').waitFor({state:'visible'});
   await page.locator('#deskReturn').click();await desk.locator('#guardTitle').waitFor({state:'visible'});assert.equal(await desk.locator('#login').isVisible(),false);
   await refresh('recovery');await desk.locator('#confirmAbsent').waitFor({state:'visible'});
   await page.locator('[data-page="journal"]').click();await desk.locator('#historyModal').waitFor({state:'visible'});
   assert.equal(await desk.locator('#stop').isVisible(),true);assert.equal(await desk.locator('#confirmAbsent').isVisible(),false);
   await desk.locator('#recoveryPanel summary').click();assert.equal(await desk.locator('#confirmAbsent').isVisible(),true);
   await page.screenshot({path:'test-screenshots/recovery-'+viewport.width+'.png'});
   await page.locator('[data-page="autopilot"]').click();await desk.locator('#balance').waitFor({state:'visible'});
   await refresh('late');await desk.locator('#lateOrderInfo').waitFor({state:'visible'});
   assert.match(await desk.locator('#lateOrderInfo').innerText(),/URGENT/);
   assert.doesNotMatch(await desk.locator('#notice').textContent(),/Previously absent order appeared/);
   await page.screenshot({path:'test-screenshots/late-'+viewport.width+'.png'});
   await refresh('idle');await desk.locator('#lateOrderInfo').waitFor({state:'hidden'});
   await page.locator('[data-page="lab"]').click();await desk.locator('#lab').waitFor({state:'visible'});
   await desk.locator('#futuresLabTab').click();await desk.locator('#futuresStatusText').filter({hasText:'Worker key configured'}).waitFor();
   assert.equal(actions.includes('futuresQuote'),false);assert.equal(actions.includes('futuresReplay'),false);
   await desk.locator('#futuresEstimate').click();await desk.locator('#futuresApproval').waitFor({state:'visible'});
   acceptDialog=false;await desk.locator('#futuresDownload').click();assert.equal(actions.includes('futuresReplay'),false);
   acceptDialog=true;await desk.locator('#futuresDownload').click();await desk.locator('#futuresResults').waitFor({state:'visible'});
   assert.match(await desk.locator('#futuresNet').innerText(),/10\.00/);
   assert.equal(await desk.locator('#futuresRanking button').count(),6);
   await desk.locator('[data-strategy="ema"]').click();assert.match(await desk.locator('#futuresNet').innerText(),/9\.00/);
   assert.match(await desk.locator('#futuresStartCT').textContent(),/8:30 AM/);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,1);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,1);
   await page.screenshot({path:'test-screenshots/futures-'+viewport.width+'.png'});
   await page.locator('[data-page="settings"]').click();await desk.locator('#settingsPage').waitFor({state:'visible'});
   await desk.locator('#practice').click();await desk.locator('#demoBanner').waitFor({state:'visible'});
   await page.locator('#paperOnly').filter({hasText:'DEMO'}).waitFor();
   await page.screenshot({path:'test-screenshots/demo-'+viewport.width+'.png'});
   assert.ok(actions.includes('status')&&actions.includes('decisions'));
   await page.locator('[data-page="lab"]').click();await desk.locator('#futuresLabPage').waitFor({state:'visible'});assert.equal(await desk.locator('#futuresEstimate').isDisabled(),true);assert.equal(await desk.locator('#futuresResults').isVisible(),false);
   assert.ok(actions.every(a=>['status','decisions','labReplay','labForward','futuresStatus','futuresQuote','futuresReplay'].includes(a)));
   assert.deepEqual(errors,[]);
   await context.close();console.log('Browser smoke passed: '+viewport.width+'px');
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
