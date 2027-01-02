// Browser smoke checks. All remote requests are intercepted; no provider credentials or real trades.
const {chromium}=require('playwright');
const directorV2=require('./director-v2-fixture.json');
const runningV2=structuredClone(directorV2.done);runningV2.job.status='running';
for(const p of runningV2.job.products){p.phase=p.product==='MES'?'training':'insufficient-cache';p.round=1;p.next=p.product==='MES'?28:0;p.count=p.product==='MES'?72:0;p.selected=null;p.result=null;p.walkForward=null;p.benchmark=null;p.provisional=p.leaders;p.leaders=[];}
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
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 try{
  for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
   const context=await browser.newContext({viewport,serviceWorkers:'block'});
   const page=await context.newPage(),actions=[],errors=[];
   let freshPlan=null,forwardRun=null,collectionJob=null,auditDamaged=false,directorV2Started=false,directorV2Complete=false,fixture='idle',acceptDialog=false,dialogs=0,quotedSpec=null,study=null,studyQuote=false,pairedStudy=null,openTrial=null,syncStage=0;const studies=new Map();let stockCacheHit=false,cache={enabled:false,count:0,capacity:500},singleCached=false,automation=false,studyJob=null;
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
     if(!['status','decisions','futuresAIComparisonStatus','futuresAIComparisonAdvance','labReplay','labForward','stockHistoryWeek','stockHistoryCacheWeek','stockOpenStatus','stockOpenRegister','stockOpenHistory','stockOpenArchive','futuresStatus','futuresCacheConfigure','futuresQuote','futuresReplay','futuresRuns','futuresRunsExport','futuresRunCreate','futuresRunGet','futuresRunQuote','futuresBatchQuote','futuresRunSkip','futuresStudyStatus','futuresStudyAuthorize','futuresStudyPause','futuresStudyResume','futuresDiscoveryStatus','futuresDirectorStatus','futuresDirectorV2Status','futuresDirectorV2Start','futuresResearchAudit','futuresResearchPlanStatus','futuresResearchPlanRegister','futuresResearchForwardStatus','futuresResearchForwardActivate','futuresResearchForwardCancel','futuresResearchForwardAudit','futuresResearchCollectionStatus','futuresResearchCollectionAuthorize','futuresResearchCollectionPause'].includes(action))return route.fulfill({status:403,headers,json:{error:'Test disallows trading actions'}});
     const now=Date.now();
     const signalRoute={kind:'signalFirst',regime:'pullback',strategy:'vwapBounce',candidates:2,estimatedRisk:18.25,netRatio:1.47,entryRisk:18.25,entryNetRatio:1.47};
     const mockRoute={kind:'pullback',strategy:'vwapBounce',efficiency:.35,volatilityRatio:1.1,direction:1};
     let body=action==='status'?{deskVersion:71,strategyVersion:1,recoveryVersion:1,monitorVersion:1,guardVersion:1,fractionalVersion:1,enabled:true,accountIdStatus:'matched',paperAccountId:'12345678-1234-1234-1234-123456789abc',accountAsOf:now,monitor:{at:now},market:{open:true,at:now,next:now+3600000},risk:{dailyBuyMax:250,dailyLossMax:25},riskUsed:0,lossUsed:0,equity:100000.49,cash:100000.49,power:200000.98,day:.46,positions:[],orders:[],journalRealized:{count:0,pnl:0}}:action==='decisions'?{start:'2026-12-17',end:'2026-12-18',summary:{n:0},groups:[],rows:[],page:0}:{warning:'No fixture results',labels:['Start'],books:[],gaps:0,updated:now};
     if(action==='stockHistoryCacheWeek'&&!stockCacheHit)return route.fulfill({status:400,headers,json:{error:'Requested week is not cached. Discovery stopped without a market-data call.'}});
     if(action==='stockHistoryWeek'||action==='stockHistoryCacheWeek'){
      assert.equal(request.confirm,true);assert.equal(request.historyVersion,1);assert.equal(request.symbol,'SPY');assert.equal(request.feed,'iex');
      const t=Date.parse(request.week+'T14:30:00Z'),bars=Array.from({length:120},(_,i)=>({time:t+i*60000,o:100+i*.02,h:100.03+i*.02,l:99.99+i*.02,c:100.02+i*.02}));
      body={historyVersion:1,source:'alpaca',symbol:'SPY',feed:'iex',week:request.week,adjustment:'raw',cached:true,bars,coverage:[{date:request.week,count:120,complete:true}]};
     }
     if(action==='stockOpenStatus'||action==='stockOpenRegister'){
      if(action==='stockOpenRegister'){assert.equal(request.confirm,true);assert.equal(request.includeAI,false);openTrial={date:'2026-12-21',registeredAt:Date.parse('2026-12-20T22:00:00Z'),status:'registered',observed:0,missed:0,barsAvailable:0,ai:false,symbol:'SPY',journalStartedAt:Date.parse('2026-12-21T14:35:00Z'),journal:[{at:Date.parse('2026-12-21T14:35:00Z'),minute:515,phase:'session',bars:{actual:4,expected:5},quote:{spreadBps:2},decisions:{vwapBounce:{code:'bar_gap',detail:'Missing IEX bars'},none:{code:'benchmark',detail:'No trading'}}}],portfolios:[{id:'vwapBounce',name:'Strict VWAP',net:0,drawdown:0,trades:[],signals:0},{id:'none',name:'No trade',net:0,drawdown:0,trades:[],signals:0}]};}
      if(action==='stockOpenStatus'&&openTrial&&syncStage>0&&openTrial.journal.length<syncStage+1){
       const i=syncStage;openTrial.journal.push({...openTrial.journal[0],at:openTrial.journal[0].at+i*60000,minute:515+i,decisions:{vwapBounce:{code:'warmup',detail:'Warmup check '+i},none:{code:'benchmark',detail:'No trading'}}});
      }
      const offset=request.cursor&&openTrial&&request.cursor.date===openTrial.date&&request.cursor.registeredAt===openTrial.registeredAt?Math.max(0,request.cursor.count-1):0;
      body={stockOpenVersion:1,journalHistoryVersion:1,model:'gpt-6-luna',study:openTrial?{...openTrial,journal:openTrial.journal.slice(offset)}:null,...(openTrial?{journalSync:{offset,total:openTrial.journal.length}}:{})};
     }
     if(action==='stockOpenHistory')body={stockOpenVersion:1,journalHistoryVersion:1,entries:[{date:'2026-12-18',status:'complete',journalMinutes:1}],nextBefore:null};
     if(action==='stockOpenArchive'){assert.equal(request.date,'2026-12-18');body={stockOpenVersion:1,journalHistoryVersion:1,archive:{...openTrial,date:'2026-12-18',status:'complete',journal:[{...openTrial.journal[0],at:Date.parse('2026-12-18T14:35:00Z'),decisions:{vwapBounce:{code:'vwap_trend',detail:'Archived trend rejection'},none:{code:'benchmark',detail:'No trading'}}}]}};
     }
     // Real backend responses from a synthetic campaign.
     if(action==='futuresResearchAudit'){
      const campaign={id:'mock-audit',version:'77.2',status:'completed'},id='compressionBreak:20:0.1:2:2:long:all:any:any:bracket',m={id,reference:false,sessions:21,trades:21,pnl:180,fees:42,slippage:52.5};
      const rows=Array.from({length:21},(_,i)=>{const date='2026-06-'+String(i+1).padStart(2,'0'),pnl=i===20?-20:10;return {date,index:i,id,reference:false,scenario:'base',pnl,fees:2,slippage:2.5,trades:[{side:'long',entryTime:date+'T14:30:00.000Z',exitBar:date+'T14:45:00.000Z',entryPrice:7000,exitPrice:7002,stopTicks:12,targetTicks:24,pnl,fees:2,reason:pnl<0?'stop':'target',mae:5,mfe:20}]}});
      if(request.segment===undefined)body={researchAuditVersion:1,campaign,available:true,markets:[{product:'MES',segments:[{key:'0',stage:'training',round:1,candidates:[m]}]},{product:'MNQ',segments:[]}]};
      else{assert.equal(request.id,campaign.id);assert.equal(request.product,'MES');assert.equal(request.segment,'0');assert.ok([0,20].includes(request.offset));body={researchAuditVersion:1,campaign,product:'MES',segment:'0',stage:'training',round:1,offset:request.offset,nextOffset:request.offset===0?20:null,rows:rows.slice(request.offset,request.offset+20).filter(r=>!auditDamaged||r.index!==20),missing:[],excluded:[]}}
     }

     if(action==='futuresResearchPlanStatus'||action==='futuresResearchPlanRegister'){
      assert.equal(request.id,'mock-audit');assert.equal(request.product,'MES');
      if(action==='futuresResearchPlanRegister'){
       assert.equal(request.confirm,true);assert.equal(request.researchPlanVersion,2);assert.equal(request.ids.length,1);assert.equal(freshPlan,null);
       const dates=[],d=new Date('2027-01-01T12:00:00Z');while(dates.length<60){d.setUTCDate(d.getUTCDate()+1);if(![0,6].includes(d.getUTCDay()))dates.push(d.toISOString().slice(0,10))}
       freshPlan={sourceCampaign:'mock-audit',product:'MES',dates,registeredAt:'2026-12-24T18:00:00Z',risk:{contracts:1,maxTradeRisk:43.25,maxDailyLoss:50,maxTrades:3},hypotheses:[{id:request.ids[0],sourceRound:1}]};
      }
      body={researchPlanVersion:1,plan:freshPlan,eligible:!freshPlan};
     }
     if(action.startsWith('futuresResearchForward')){
      assert.equal(request.id,'mock-audit');assert.equal(request.product,'MES');assert.ok(freshPlan);
      if(action==='futuresResearchForwardActivate'){assert.equal(request.confirm,true);assert.equal(request.researchForwardVersion,1);assert.equal(forwardRun,null);forwardRun={status:'collecting',complete:0,deadline:'2027-04-01T20:00:00Z',awaitingCache:[],missing:[],results:null};}
      if(action==='futuresResearchForwardCancel'){assert.equal(request.confirm,true);forwardRun={...forwardRun,status:'cancelled',reason:'Cancelled by operator'};}
      body={researchForwardVersion:1,eligible:!forwardRun,run:forwardRun};
      if(action==='futuresResearchForwardAudit'){assert.equal(forwardRun.status,'completed');const i=request.offset;body={researchForwardAuditVersion:1,id:request.id,product:request.product,offset:i,nextOffset:i+10<60?i+10:null,rows:i===0?[{index:0,date:freshPlan.dates[0],candidates:[{id:freshPlan.hypotheses[0].id,scenarios:[{label:'base',pnl:10,trades:1,tradeAudit:[{pnl:10}]},{label:'stress',pnl:7.5,trades:1,tradeAudit:[{pnl:7.5}]}]}]}]:[]};}
     }
     if(action.startsWith('futuresResearchCollection')){
      assert.equal(request.id,'mock-audit');assert.equal(request.product,'MES');assert.ok(forwardRun);
      collectionJob??={status:'disabled',maxCents:0,reservedCents:0,entries:[],message:'No automatic downloads authorized.'};
      if(action==='futuresResearchCollectionAuthorize'){assert.equal(request.confirm,true);assert.equal(request.collectionVersion,1);assert.equal(request.maxCents,0);collectionJob={...collectionJob,status:'enabled',message:'Authorized'};}
      if(action==='futuresResearchCollectionPause'){assert.equal(request.confirm,true);collectionJob={...collectionJob,status:'paused',message:'Paused'};}
      body={collectionVersion:1,eligible:forwardRun.status==='collecting',cache:{enabled:true,count:88,capacity:500},job:collectionJob,awaitingCache:[],globalBlock:null};
     }
     if(action==='futuresAIComparisonAdvance')body={status:'running'};
     if(action==='futuresAIComparisonStatus')body={status:'running',cost:.002,reservedCents:2,sessions:[{decisions:[{},{}],result:null}]};
     if(action==='futuresDirectorV2Status')body=directorV2Started?(directorV2Complete?directorV2.done:runningV2):directorV2.preflight;
     if(action==='futuresDirectorV2Start'){assert.deepEqual(request.markets,['MES','MNQ']);assert.deepEqual(request.maxTradeRisk,{MES:43.25,MNQ:43.25});assert.equal(request.maxCents,0);assert.equal(request.confirm,true);directorV2Started=true;body=runningV2;}
     if(action==='futuresDirectorStatus')body={directorVersion:1,job:{id:'director-test',status:'running',ai:{maxCents:100,reservedCents:15,estimatedCost:.001,attempts:[{}]},products:[{product:'MES',round:1,phase:'training',next:2,count:88,trainingCount:88,hypotheses:12,excluded:0,journal:[{source:'OpenAI gpt-6-luna',analysis:'Explore',ids:[]}],leaders:[],baselines:[]},{product:'MNQ',round:1,phase:'insufficient-cache',next:0,count:0,trainingCount:0,hypotheses:0,excluded:0,journal:[],leaders:[],baselines:[]}]}};
     if(action==='futuresDiscoveryStatus')body={discoveryVersion:1,job:{id:'discovery-test',status:'running',candidates:146,message:'Cache only',products:[{product:'MES',count:121,next:10,status:'training',leaders:[]},{product:'MNQ',count:0,next:0,status:'insufficient-cache',leaders:[]}]}};
     if(action==='futuresStatus')body={futuresVersion:1,comparisonVersion:1,campaignVersion:1,strategyRevision:9,forwardStudyVersion:1,configured:true,cache,estimatedReserved:0,downloads:0,limits:{maxDownloadsPerDay:1000,maxEstimatedPerDay:1,maxEstimatedPerRun:.10,maxStudySessions:automation?1000:100,maxBatchSessions:30},...(automation?{studyAutomationVersion:1,maxStudyCents:10000}:{})};
     if(action.startsWith('futuresStudy')){
      const r=studies.get(request.runId);
      if(action==='futuresStudyAuthorize'){
       assert.equal(request.confirm,true);assert.equal(request.maxCents,0);assert.equal(r.count,1000);assert.equal(r.product,'MNQ');
       studyJob={runId:r.id,status:'running',maxCents:0,reserved:0,completed:0,excluded:0,count:r.count,nextDate:r.sessions[0].date};
      }
      if(action==='futuresStudyPause'||action==='futuresStudyResume')studyJob.status=action==='futuresStudyPause'?'paused':'running';
      if(action==='futuresStudyStatus'&&studyJob?.status==='running')studyJob={...studyJob,completed:31,nextDate:r.sessions[31].date};
      body={studyAutomationVersion:1,activeRunId:studyJob?.status==='running'?studyJob.runId:null,job:studyJob?.runId===request.runId?studyJob:null};
     }
     if(action==='futuresCacheConfigure'){assert.equal(request.confirm,true);cache={...cache,enabled:request.enabled,count:request.enabled?cache.count:0};body={campaignVersion:1,strategyRevision:9,cache}}
     if(action==='futuresQuote'){singleCached=cache.enabled&&cache.count>0;assert.equal(request.tickSettings.fixedStop,12);assert.equal(request.tickSettings.fixedTarget,24);studyQuote=false;quotedSpec={product:request.product,start:request.start,end:request.end};body={futuresVersion:1,comparisonVersion:1,quote:{id:'mock-quote',spec:quotedSpec,tickSettings:request.tickSettings,cached:singleCached,cost:singleCached?0:.02,expires:now+120000},estimatedReserved:0,downloads:0}}
     if(action==='futuresReplay'&&!studyQuote){if(cache.enabled&&!singleCached)cache.count++;assert.equal(request.confirm,true);assert.equal(request.id,'mock-quote');body={futuresVersion:1,comparisonVersion:1,spec:quotedSpec,estimate:singleCached?0:.02,estimatedReserved:singleCached ? .04 : .02,downloads:singleCached?2:1,cache,cached:singleCached,cacheStored:cache.enabled,missingEdges:0,result:{source:'databento',product:quotedSpec.product,instrumentId:12,capital:500,netPnl:10,endingEquity:510,maxDrawdown:5,trades:[{side:'long',reason:'target',pnl:10,entryTime:quotedSpec.start,exitBar:quotedSpec.end,entryPrice:7000,exitPrice:7002,maxAdverseDollars:5}],equity:[{value:500},{value:495},{value:510}],fees:2,winRate:1,syntheticMinutes:0,baselinePnl:0}}}
     if(action==='futuresReplay'&&!studyQuote){body.comparison={comparisonVersion:1,portfolios:['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','crt','momentum','adaptive','regime','regimeReserve','signalFirst','signalFirstReserve'].map((id,i)=>({...body.result,id,name:id.toUpperCase(),description:'Mock rule',netPnl:10-i,endingEquity:510-i,...((id.startsWith('regime')||id.startsWith('signalFirst'))?{trades:body.result.trades.map(t=>({...t,route:id.startsWith('signalFirst')?signalRoute:mockRoute}))}:{}),...(id.endsWith('Reserve')?{workingCapital:Math.min(500,510-i),protectedReserve:Math.max(0,10-i)}:{})}))}}
     const policyFixture={expectancy:{lookback:30,minSessions:20,minTrades:20,sePenalty:1},expectancyConservative:{lookback:30,minSessions:20,minTrades:20,sePenalty:2},expectancyStrict:{lookback:30,minSessions:20,minTrades:20,sePenalty:2.5},expectancyLong:{lookback:60,minSessions:50,minTrades:20,sePenalty:2}};
     const idle=id=>id.startsWith('expectancy')||id==='noTrade'||id==='vwapBounceLimit';
     const stats=(pnl=0,done=false,id='')=>{
      if(idle(id))pnl=0;
      const traded=done&&!idle(id),isSelector=id.startsWith('regime')||id.startsWith('signalFirst')||id.startsWith('expectancy');
      return {start:500,end:500+pnl,netPnl:pnl,maxDrawdown:traded?5:0,trades:traded?1:0,winRate:traded?1:null,profitFactor:null,noLosses:traded,expectancy:traded?pnl:null,maxConsecutiveLosses:0,returnPct:pnl/5,fees:traded?2:0,daily:done?[{date:'2026-12-08',phase:'research',pnl,end:500+pnl,drawdown:traded?5:0,trades:traded?1:0,...(isSelector?{routes:traded?[{entryTime:'2026-12-08T17:31:00Z',side:'long',reason:'target',pnl,route:id.startsWith('signalFirst')?signalRoute:mockRoute}]:[]}:{}),...(id.endsWith('Reserve')?{workingCapital:500,protectedReserve:pnl,reserveTransfer:pnl}:{})}]:[],...(id.endsWith('Reserve')?{workingCapital:500,protectedReserve:pnl,startingReserve:0}:{})};
     };
     const resetStats=(done=false,id='')=>{const traded=done&&!idle(id);return {netPnl:traded?10:0,trades:traded?1:0,sessions:done?1:0,tradingDays:traded?1:0,maxSessionDrawdown:traded?5:0,expectancy:traded?10:null,daily:done?[{date:'2026-12-08',pnl:traded?10:0,trades:traded?1:0}]:[]}};
     if(action==='futuresRunCreate'&&request.mode==='forwardOpen'){
      assert.equal(request.tickSettings,undefined);assert.equal(request.endDate,undefined);
      const source=studies.get('mock-study-1'),ids=['vwapBounce','adaptive','expectancyConservative','noTrade'],dates=[];
      for(let t=now+86400000;dates.length<100;t+=86400000){const date=new Date(t);if(date.getUTCDay()!==0&&date.getUTCDay()!==6)dates.push(date.toISOString().slice(0,10))}
      const portfolios=ids.map(id=>({id,name:id,overall:{...stats(0,false,id),start:1000,end:1000},research:{...stats(0,false,id),start:1000,end:1000},validation:{...stats(0,false,id),start:1000,end:1000}}));
      const registeredPolicy={id:'expectancyConservative',fixedEvaluation:{ids:['vwapBounce','adaptive'],phase:'overall',basis:'carried',benchmark:'noTrade',minCompletedSessions:90,minTrades:20,sePenalty:2.5},selectorEvaluation:{primary:false,phase:'validation',expected:'inconclusive'}};
      const blankAssessment={sessions:0,trades:0,netPnl:0,mean:null,se:null,score:null};
      study={id:'mock-forward',mode:'forwardOpen',forwardStudyVersion:1,registeredAt:now,registeredPolicy,product:'MES',capital:1000,window:'open',tickSettings:source.tickSettings,count:100,split:70,endDate:dates.at(-1),modelRevision:'v76-model1-r9',editable:true,next:0,sessions:dates.map((date,i)=>({date,start:date+'T14:30:00.000Z',end:date+'T16:30:00.000Z',phase:i<70?'research':'validation',state:'pending'})),portfolios,dailyReset:ids.map(id=>({id,name:id,overall:resetStats(),research:resetStats(),validation:resetStats()})),expectancyPolicies:{expectancyConservative:policyFixture.expectancyConservative},forwardOpen:{policy:registeredPolicy,status:'pending',complete:false,assessment:blankAssessment,fixedAssessments:registeredPolicy.fixedEvaluation.ids.map(id=>({id,status:'pending',assessment:blankAssessment})),benchmarkPnl:0,selected:0,warmup:0,abstained:0,excluded:0}};
      studies.set(study.id,study);body={campaignVersion:1,run:study};
     }
     else if(action==='futuresRunCreate'){assert.equal(request.tickSettings.fixedStop,12);study={id:'mock-study-'+(studies.size+1),product:request.product,capital:request.capital,window:request.window,tickSettings:request.tickSettings,count:request.count,endDate:request.endDate,modelRevision:'v76-model1-r9',editable:true,next:0,sessions:(request.count===5?['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14']:Array.from({length:request.count},(_,i)=>new Date(Date.parse('2026-12-14')-(request.count-1-i)*86400000).toISOString().slice(0,10))).map((d,i)=>({date:d,start:d+'T'+(request.window==='midday'?'17:00':'14:30')+':00.000Z',end:d+'T'+(request.window==='midday'?'19:00':'16:30')+':00.000Z',phase:i<Math.floor(request.count*.7)?'research':'validation',state:'pending'})),portfolios:['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','crt','momentum','adaptive','regime','regimeReserve','signalFirst','signalFirstReserve','expectancy','expectancyReserve','expectancyConservative','expectancyStrict','expectancyLong','noTrade','vwapBounceLimit'].map(id=>({id,name:id,overall:stats(0,false,id),research:stats(0,false,id),validation:stats(0,false,id)}))};study.limitExperiment={policy:{id:'vwapBounceLimit',minValidationTrades:20,sePenalty:2},planMatches:false,complete:false,status:'exploratory',assessment:{sessions:0,trades:0,netPnl:0,mean:null,se:null,score:null},baselinePnl:0,benchmarkPnl:0,dailyResetPnl:0,baseCost:4.5,sensitivity:[{cost:4.5,netPnl:0},{cost:6.5,netPnl:0},{cost:8.5,netPnl:0}],excludedValidation:0,orders:0,filled:0,expiredUntouched:0,expiredGap:0,rejectedRisk:0};study.expectancyPolicies=policyFixture;study.dailyReset=study.portfolios.filter(p=>!p.id.endsWith('Reserve')).map(p=>({id:p.id,name:p.name,overall:resetStats(),research:resetStats(),validation:resetStats()}));studies.set(study.id,study);body={campaignVersion:1,run:study}}
     if(action==='futuresRuns')body={campaignVersion:1,maxSavedStudies:50,runs:[...studies.values()].map(r=>({mode:r.mode,forwardStudyVersion:r.forwardStudyVersion,id:r.id,product:r.product,count:r.count,endDate:r.endDate,window:r.window,capital:r.capital,tickSettings:r.tickSettings,modelRevision:r.modelRevision,completed:r.next,excluded:0}))};
     if(action==='futuresRunGet'){study=studies.get(request.runId);body={campaignVersion:1,run:study}}
     if(action==='futuresRunsExport')body={campaignVersion:1,exportVersion:1,exportedAt:new Date(now).toISOString(),studyCount:studies.size,studies:[...studies.values()]};
     if(action==='futuresRunQuote'){studyQuote=true;study=studies.get(request.runId);pairedStudy=request.pairedRunId?studies.get(request.pairedRunId):null;const d=study.sessions[study.next];body={campaignVersion:1,quote:{id:'study-quote',tickSettings:study.tickSettings,campaign:{runId:study.id,date:d.date},...(pairedStudy?{paired:{runId:pairedStudy.id,date:d.date},pairedTickSettings:pairedStudy.tickSettings}:{}),spec:{product:study.product,start:d.start,end:d.end},cached:false,cost:.02,expires:now+120000},estimatedReserved:.02,downloads:1}}
     if(action==='futuresBatchQuote'){
      const r=studies.get(request.runId),items=r.sessions.slice(r.next,r.next+30).map((s,i)=>({campaign:{date:s.date,runId:r.id,index:r.next+i,state:s.state},spec:{product:r.product,start:s.start,end:s.end},cached:i===0,cost:i===0?0:.02}));
      body={campaignVersion:1,batch:{id:'mock-batch',strategyRevision:9,runId:r.id,tickSettings:r.tickSettings,items,total:items.reduce((n,x)=>n+x.cost,0),cachedCount:1,paidCount:items.length-1,offset:0,expires:now+120000},cache,estimatedReserved:.04,downloads:2}
     }
     if(action==='futuresReplay'&&studyQuote){assert.equal(request.id,'study-quote');assert.equal(request.confirm,true);for(const r of [study,pairedStudy].filter(Boolean)){r.sessions[0].state='done';r.sessions[0].walkForward=Object.fromEntries(Object.keys(policyFixture).map(id=>[id,{strategy:null,reason:'warmup',priorSessions:0,eligible:0}]));r.dailyReset.forEach(p=>{p.overall=resetStats(true,p.id);p.research=resetStats(true,p.id)});r.next=1;r.portfolios.forEach(p=>{p.overall=stats(10,true,p.id);p.research=stats(10,true,p.id);if(p.id.endsWith('Reserve'))p.validation={...p.validation,start:p.research.end,end:p.research.end,workingCapital:500,protectedReserve:p.research.protectedReserve,startingReserve:p.research.protectedReserve}})}body={campaignVersion:1,run:study,...(pairedStudy?{pairedRun:pairedStudy}:{}),estimatedReserved:.04,downloads:2};studyQuote=false}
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
   assert.match(await desk.locator('#deskBuild').textContent(),/UI v79\.0.*Engine v71/);
   assert.equal(await desk.locator('#deskBuild').isVisible(),false);
   assert.equal(await page.locator('#appVersion').innerText(),'v79.0');
   assert.equal(await desk.locator('#demoBanner').isVisible(),false);
   await page.locator('[data-page="journal"]').click();
   await desk.locator('#historyModal').waitFor({state:'visible'});
   await desk.locator('#jResults').waitFor({state:'visible'});
   assert.equal(await desk.locator('#stop').isVisible(),true);
   await page.locator('[data-page="settings"]').click();
   await desk.locator('#settingsPage').waitFor({state:'visible'});
   assert.match(await desk.locator('#connectionSummary').innerText(),/UUID verified/);
   await desk.locator('#tick_fixedStop').fill('18');await desk.locator('#tick_fixedTarget').fill('36');
   await desk.locator('#tickSettingsSave').click();assert.match(await desk.locator('#tickSettingsSummary').innerText(),/Fixed 18\/36 ticks/);
   await desk.locator('#tick_atrMin').fill('33');await desk.locator('#tickSettingsSave').click();assert.match(await desk.locator('#tickSettingsStatus').innerText(),/Check ATR/);
   assert.match(await desk.locator('#tickSettingsSummary').innerText(),/Fixed 18\/36 ticks/);
   await desk.locator('#tickSettingsReset').click();assert.match(await desk.locator('#tickSettingsSummary').innerText(),/Fixed 12\/24 ticks · ATR 12–32 ticks, 2× ATR/);
   assert.equal(await desk.locator('#tick_maxDailyLoss').inputValue(),'50');assert.equal(await desk.locator('#tick_maxTrades').inputValue(),'3');
   await desk.locator('#tickSettingsOriginal').click();assert.match(await desk.locator('#tickSettingsSummary').innerText(),/ATR 8–24 ticks, 1.5× ATR/);await desk.locator('#tickSettingsReset').click();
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
   assert.equal(await desk.locator('#researchOverview').isVisible(),true);await desk.locator('#mesAIRun').click();await desk.getByText(/0\/1 sessions complete/).waitFor();assert.equal(await desk.locator('#directorV2Panel').isVisible(),false);await desk.locator('#riBatch').selectOption('7');assert.match(await desk.locator('#riVerdict').innerText(),/failed/);await desk.locator('#riBatch').selectOption('9');await desk.locator('#riHistorical').click();assert.equal(await desk.locator('#directorV2Panel').isVisible(),true);assert.equal(await desk.locator('#futuresArchivePanel').isVisible(),false);assert.equal(await desk.locator('#futuresToolsPanel').isVisible(),false);assert.equal(await desk.locator('#stockLabPage').isVisible(),false);
   await desk.locator('.lab-advanced summary').click();await desk.locator('#stockLabTab').click();await desk.locator('#stockOpenModel').filter({hasText:'gpt-6-luna'}).waitFor();
   await desk.locator('#stockHistoryEnd').fill('2026-01-26');
   acceptDialog=false;await desk.locator('#stockHistoryRun').click();assert.equal(actions.includes('stockHistoryWeek'),false);
   acceptDialog=true;await desk.locator('#stockHistoryRun').click();await desk.locator('#stockReplayStatus').filter({hasText:'ALPACA · IEX historical opening bars'}).waitFor();assert.match(await desk.locator('#stockHistoryStatus').innerText(),/4 calendar sessions · 4 complete/);assert.equal(actions.filter(a=>a==='stockHistoryWeek').length,4);assert.equal(await desk.locator('#stockReplayTable tbody tr').count(),8);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:'test-screenshots/stock-history-'+viewport.width+'.png'});
   acceptDialog=true;await desk.locator('#stockHistoryDiscovery').click();await desk.locator('#stockDiscoveryStatus').filter({hasText:'not cached'}).waitFor();assert.equal(actions.filter(a=>a==='stockHistoryCacheWeek').length,1);assert.equal(actions.filter(a=>a==='stockHistoryWeek').length,4);
   acceptDialog=true;await desk.locator('#stockHistoryDiagnostic').click();await desk.locator('#stockDiscoveryStatus').filter({hasText:'not cached'}).waitFor();assert.equal(actions.filter(a=>a==='stockHistoryCacheWeek').length,2);
   acceptDialog=true;await desk.locator('#stockHistoryCacheExport').click();await desk.locator('#stockCacheStatus').filter({hasText:'not cached'}).waitFor();assert.equal(actions.filter(a=>a==='stockHistoryCacheWeek').length,3);assert.equal(await desk.locator('#stockCacheDownload').isDisabled(),true);assert.equal(await desk.locator('#stockCacheCopy').isDisabled(),true);
   stockCacheHit=true;acceptDialog=true;await desk.locator('#stockHistoryCacheExport').click();await desk.locator('#stockCacheStatus').filter({hasText:'Ready: 480 bars, 4 complete sessions, 4 cached weeks'}).waitFor();assert.equal(actions.filter(a=>a==='stockHistoryCacheWeek').length,7);assert.equal(actions.filter(a=>a==='stockHistoryWeek').length,4);const stockDownload=page.waitForEvent('download');await desk.locator('#stockCacheDownload').click();const stockFile=await stockDownload;const stockExported=JSON.parse(fs.readFileSync(await stockFile.path(),'utf8'));assert.equal(stockExported.barCount,480);assert.equal(stockExported.records.length,4);assert.equal(stockExported.completeSessions,4);stockCacheHit=false;
   acceptDialog=false;await desk.locator('#stockOpenRegister').click();assert.equal(actions.includes('stockOpenRegister'),false);
   acceptDialog=true;await desk.locator('#stockOpenRegister').click();await desk.locator('#stockOpenStatus').filter({hasText:'registered'}).waitFor();
   await desk.locator('#stockOpenRanking').filter({hasText:'Strict VWAP'}).waitFor();assert.equal(await desk.locator('#stockOpenRegister').isDisabled(),true);assert.equal(await desk.locator('#stockOpenAI').isChecked(),false);
   await desk.locator('#stockOpenJournalCounts').filter({hasText:'Missing opening-window bars'}).waitFor();await desk.locator('#stockOpenJournalCoverage').filter({hasText:'5 elapsed minutes unrecorded'}).waitFor();await desk.locator('#stockOpenJournalDetails summary').click();await desk.locator('#stockOpenJournalRows').filter({hasText:'Missing IEX bars'}).waitFor();await desk.locator('#stockOpenJournalPortfolio').selectOption('none');await desk.locator('#stockOpenJournalCounts').filter({hasText:'No-trade benchmark'}).waitFor();
   syncStage=1;await desk.locator('#stockOpenRefresh').click();await desk.locator('#stockOpenJournalCoverage').filter({hasText:'2 recorded decision minutes'}).waitFor();
   syncStage=2;await desk.locator('#stockOpenRefresh').click();await desk.locator('#stockOpenJournalCoverage').filter({hasText:'3 recorded decision minutes'}).waitFor();
   await desk.locator('#stockOpenHistory summary').click();await desk.locator('#stockOpenHistoryLoad').click();
   await desk.locator('#stockOpenHistoryDate').locator('option[value="2026-12-18"]').waitFor({state:'attached'});
   await desk.locator('#stockOpenHistoryDate').selectOption('2026-12-18');await desk.locator('#stockOpenHistoryOpen').click();
   await desk.locator('#stockOpenJournalTitle').filter({hasText:'2026-12-18 (archived)'}).waitFor();await desk.locator('#stockOpenJournalPortfolio').selectOption('vwapBounce');await desk.locator('#stockOpenJournalRows').filter({hasText:'Archived trend rejection'}).waitFor();
   await desk.locator('#stockOpenHistoryCurrent').click();await desk.locator('#stockOpenJournalCoverage').filter({hasText:'3 recorded decision minutes'}).waitFor();
   await page.screenshot({path:'test-screenshots/stock-open-'+viewport.width+'.png'});
   await desk.locator('#futuresArchiveTab').click();assert.equal(await desk.locator('#directorV2Panel').isVisible(),false);assert.equal(await desk.locator('#directorPanel').isVisible(),false);await desk.locator('#archive771 summary').first().click();await desk.locator('#archive77 summary').first().click();await desk.locator('#futuresStatusText').filter({hasText:'Worker key configured'}).waitFor({state:'attached'});await desk.locator('#discoveryStatus').filter({hasText:'146 hypotheses'}).waitFor();assert.ok(await desk.locator('#discoveryResults').innerText().then(x=>x.includes('10 / 121')));await desk.locator('#directorStatus').filter({hasText:'running'}).waitFor();assert.match(await desk.locator('#directorBudget').innerText(),/\$1\.00 total/);assert.match(await desk.locator('#directorResults').innerText(),/2 \/ 88 training windows/);
   await desk.locator('#futuresLabTab').click();await desk.locator('#directorV2Status').filter({hasText:'Ready. Check which markets will run'}).waitFor();
   assert.match(await desk.locator('#directorV2Risk').innerText(),/1 contract · planned loss per trade up to \$43\.25 MES and \$18\.50 MNQ · \$50\.00 daily loss gate · 3 trades/);
   assert.match(await desk.locator('#directorV2Results').innerText(),/MES · will run[\s\S]*MNQ · will not run[\s\S]*at \$18\.50 a trade, the tightest stop fits 0% of the time/);
   assert.equal(await desk.locator('#directorV2MnqRisk').inputValue(),'18.5');await desk.locator('#directorV2MnqRisk').selectOption('43.25');
   assert.match(await desk.locator('#directorV2Results').innerText(),/MNQ · will run/);assert.match(await desk.locator('#directorV2Risk').innerText(),/\$43\.25 MES and \$43\.25 MNQ/);
   acceptDialog=false;await desk.locator('#directorV2Start').click();assert.equal(actions.includes('futuresDirectorV2Start'),false);
   acceptDialog=true;await desk.locator('#directorV2Start').click();await desk.locator('#directorV2Status').filter({hasText:'running'}).waitFor();
   assert.equal(await desk.locator('#directorV2Setup').isVisible(),false);assert.equal(await desk.locator('#directorV2Pause').isVisible(),true);assert.equal(await desk.locator('#directorV2Resume').isVisible(),false);assert.equal(await desk.locator('#directorV2Cancel').isVisible(),false);
   assert.equal(await desk.locator('#directorV2Results progress').count(),1);assert.match(await desk.locator('#directorV2Results').innerText(),/Current leaders · provisional/);
   await desk.locator('.research-candidate summary').first().click();
   await desk.locator('#directorV2Refresh').click();await desk.locator('#directorV2Refresh:enabled').waitFor();await desk.locator('.research-candidate details[open]').first().waitFor();
   await page.screenshot({path:'test-screenshots/research-active-'+viewport.width+'.png'});
   directorV2Complete=true;await desk.locator('#directorV2Refresh').click();await desk.locator('#directorV2Status').filter({hasText:'completed'}).waitFor();
   const v2Text=await desk.locator('#directorV2Results').innerText();for(const x of [/MES · historical candidate/,/MNQ · /,/same signals on shuffled days/,/Direction check on later data/,/earned without a signal/,/Walk-forward/,/Random-entry benchmark/,/Verdict on later data/,/Historical drawdown/,/Could the account sit through it\?/,/MES experiment memory/])assert.match(v2Text,x);
   assert.equal(await desk.locator('#directorV2Start').isDisabled(),true);assert.equal(await desk.locator('#directorV2Start').isVisible(),false);assert.equal(await desk.locator('#directorV2Setup').isVisible(),false);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await desk.locator('#directorV2Results strong').filter({hasText:'Verdict on later data'}).scrollIntoViewIfNeeded();await page.screenshot({path:'test-screenshots/director-v2-'+viewport.width+'.png'});
   await desk.locator('#futuresResultsTab').click();
   await desk.locator('#researchAuditStatus').filter({hasText:'21 saved simulated trade rows'}).waitFor();
   assert.match(await desk.locator('#researchIntelOutput').innerText(),/\$180\.00/);
   assert.match(await desk.locator('#researchIntelOutput').innerText(),/Training only/);
   await desk.locator('#researchIntelExtra').selectOption('4.5');
   assert.match(await desk.locator('#researchIntelOutput').innerText(),/\$85\.50/);
   await desk.locator('#freshPlanChooser summary').click();await desk.locator('#freshPlanOptions input').first().check();
   acceptDialog=false;await desk.locator('#freshPlanRegister').click();assert.equal(actions.includes('futuresResearchPlanRegister'),false);
   acceptDialog=true;await desk.locator('#freshPlanRegister').click();await desk.locator('#freshPlanStatus').filter({hasText:'registered and locked'}).waitFor();
   assert.equal(await desk.locator('#freshPlanRegister').isVisible(),false);
   await desk.locator('#freshForwardActivate:enabled').waitFor();
   acceptDialog=false;await desk.locator('#freshForwardActivate').click();assert.equal(actions.includes('futuresResearchForwardActivate'),false);
   acceptDialog=true;await desk.locator('#freshForwardActivate').click();await desk.locator('#freshForwardStatus').filter({hasText:'collecting'}).waitFor();
   assert.match(await desk.locator('#freshForwardDetails').innerText(),/Results withheld/);
   assert.equal(await desk.locator('#freshForwardActivate').isVisible(),false);
   await desk.locator('#collectionStatus').filter({hasText:'disabled'}).waitFor();
   await desk.locator('#collectionAuthorize:enabled').waitFor();
   acceptDialog=false;await desk.locator('#collectionAuthorize').click();assert.equal(actions.includes('futuresResearchCollectionAuthorize'),false);
   acceptDialog=true;await desk.locator('#collectionAuthorize').click();await desk.locator('#collectionStatus').filter({hasText:'enabled'}).waitFor();
   await desk.locator('#collectionPause').click();await desk.locator('#collectionStatus').filter({hasText:'paused'}).waitFor();
   await desk.locator('#freshForwardCancel:enabled').waitFor();acceptDialog=false;await desk.locator('#freshForwardCancel').click();assert.equal(actions.includes('futuresResearchForwardCancel'),false);
   acceptDialog=true;await desk.locator('#freshForwardCancel').click();await desk.locator('#freshForwardStatus').filter({hasText:'Cancelled'}).waitFor();
   assert.equal(await desk.locator('#freshForwardActivate').isVisible(),false);

   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await desk.locator('#researchIntelOutput').scrollIntoViewIfNeeded();await page.screenshot({path:'test-screenshots/research-intelligence-'+viewport.width+'.png'});
   await desk.locator('#futuresTradeTab').click();
   await desk.locator('#researchAuditStatus').filter({hasText:'21 saved simulated trade rows'}).waitFor();
   await desk.locator('#researchAuditContent').waitFor({state:'visible'});
   assert.match(await desk.locator('#researchAuditSummary').innerText(),/\$180\.00/);
   assert.equal(await desk.locator('#researchAuditRows .item').count(),20);
   await desk.locator('#researchAuditNext').click();assert.equal(await desk.locator('#researchAuditRows .item').count(),1);
   await desk.locator('#researchAuditOutcome').selectOption('losses');assert.match(await desk.locator('#researchAuditRows').innerText(),/\-\$20\.00/);
   await desk.locator('#researchAuditDate').fill('2026-06-01');assert.match(await desk.locator('#researchAuditRows').innerText(),/No trades match/);
   await desk.locator('#researchAuditDate').fill('');await desk.locator('#researchAuditOutcome').selectOption('all');
   const auditDownload=page.waitForEvent('download');await desk.locator('#researchAuditExportAll').click();const csv=await auditDownload;assert.match(csv.suggestedFilename(),/MES-all-scenarios\.csv$/);
   const csvPath=await csv.path(),csvText=fs.readFileSync(csvPath,'utf8');assert.equal(csvText.trim().split('\n').length,22);assert.match(csvText,/"training","1","base"/);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await desk.locator('#researchAuditSummary').scrollIntoViewIfNeeded();await page.screenshot({path:'test-screenshots/research-audit-'+viewport.width+'.png'});
   auditDamaged=true;await desk.locator('#researchAuditLoad').click();await desk.locator('#researchAuditStatus').filter({hasText:'export blocked'}).waitFor();assert.equal(await desk.locator('#researchAuditContent').isVisible(),false);
   auditDamaged=false;await desk.locator('#futuresLabTab').click();
   assert.match(await desk.locator('#futuresBudget').textContent(),/0 \/ 1000 downloads/);
   assert.equal(actions.includes('futuresQuote'),false);assert.equal(actions.includes('futuresReplay'),false);
   await desk.locator('#futuresArchiveTab').click();await desk.locator('#futuresCachePanel summary').click();
   acceptDialog=false;await desk.locator('#futuresCacheToggle').click();assert.equal(actions.includes('futuresCacheConfigure'),false);
   acceptDialog=true;await desk.locator('#futuresCacheToggle').click();await desk.locator('#futuresCacheStatus').filter({hasText:'Retention enabled'}).waitFor();
   await desk.locator('#futuresToolsTab').click();await desk.locator('#futuresEstimate').click();await desk.locator('#futuresApproval').waitFor({state:'visible'});
   acceptDialog=false;await desk.locator('#futuresDownload').click();assert.equal(actions.includes('futuresReplay'),false);
   acceptDialog=true;await desk.locator('#futuresDownload').click();await desk.locator('#futuresResults').waitFor({state:'visible'});
   assert.match(await desk.locator('#futuresNet').innerText(),/10\.00/);
   assert.equal(await desk.locator('#futuresRanking button').count(),12);
   await desk.locator('[data-strategy="regimeReserve"]').click();await desk.locator('#futuresReserve').filter({hasText:'Protected reserve'}).waitFor();
   assert.equal(await desk.locator('[data-strategy="vwapBounce"]').count(),1);
   await desk.locator('[data-strategy="ema"]').click();assert.match(await desk.locator('#futuresNet').innerText(),/9\.00/);
   assert.match(await desk.locator('#futuresStartCT').textContent(),/8:30 AM/);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,1);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,1);
   await page.screenshot({path:'test-screenshots/futures-'+viewport.width+'.png'});
   await desk.locator('#futuresCampaignTab').click();
   await desk.locator('#campaignWindow').selectOption('midday');
   await desk.locator('#campaignCreate').click();
   await desk.locator('#campaignRun').waitFor({state:'visible'});
   assert.match(await desk.locator('#campaignTitle').textContent(),/Midday/);
   await desk.locator('#campaignListNote').filter({hasText:'1 / 50 saved studies'}).waitFor();
   assert.equal(actions.filter(a=>a==='futuresReplay').length,1);
   await page.locator('[data-page="settings"]').click();await desk.locator('#settingsPage').waitFor({state:'visible'});
   await desk.locator('#tickSettingsOriginal').click();
   await page.locator('[data-page="lab"]').click();await desk.locator('#campaignCreate').click();
   await desk.locator('#campaignTickSnapshot').filter({hasText:'ATR 8–24 ticks'}).waitFor();
   await desk.locator('#campaignPair').selectOption('mock-study-1');
   await desk.locator('#campaignEstimate').click();
   await desk.locator('#campaignApproval').waitFor({state:'visible'});
   assert.match(await desk.locator('#campaignQuoteText').innerText(),/one download for both/);
   assert.match(await desk.locator('#campaignQuoteText').innerText(),/Midday/);
   acceptDialog=false;await desk.locator('#campaignDownload').click();
   assert.equal(actions.filter(a=>a==='futuresReplay').length,1);
   acceptDialog=true;await desk.locator('#campaignDownload').click();
   await desk.locator('#campaignProgress').filter({hasText:'1 completed'}).waitFor();
   assert.equal(await desk.locator('#campaignReset').isVisible(),true);
   assert.equal(await desk.locator('#campaignRanking button').count(),19);
   assert.match(await desk.locator('#campaignLimitStatus').innerText(),/Exploratory only/);
   assert.match(await desk.locator('#campaignLimitSensitivity').innerText(),/6\.50/);
   assert.match(await desk.locator('#campaignBudget').textContent(),/2 \/ 1000 downloads/);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,2);
   assert.match(await desk.locator('#campaignNet').innerText(),/10\.00/);
   await desk.locator('[data-campaign-strategy="regimeReserve"]').click();
   assert.match(await desk.locator('#campaignProtected').textContent(),/10\.00/);
   assert.match(await desk.locator('#campaignWorking').textContent(),/500\.00/);
   await desk.locator('#campaignRoutes summary').click();
   assert.match(await desk.locator('#campaignRouteLog').textContent(),/Strict VWAP bounce/);
   await desk.locator('#campaignReset summary').click();assert.match(await desk.locator('#campaignResetRanking').textContent(),/1 trades/);
   await desk.locator('#campaignWalkForward summary').click();assert.match(await desk.locator('#campaignWalkLog').textContent(),/warmup/);
   await desk.locator('#campaignWalkPolicy').selectOption('expectancyLong');assert.match(await desk.locator('#campaignWalkNote').textContent(),/minimum 50 sessions/);
   await desk.locator('#campaignWalkPolicy').selectOption('expectancyStrict');assert.match(await desk.locator('#campaignWalkNote').textContent(),/2.5 SE/);
   await desk.locator('[data-campaign-strategy="noTrade"]').click();assert.match(await desk.locator('#campaignNet').innerText(),/0\.00/);
   await desk.locator('[data-campaign-strategy="regimeReserve"]').click();
   await desk.locator('#campaignValidation').click();
   assert.match(await desk.locator('#campaignProtected').textContent(),/10\.00/);
   assert.match(await desk.locator('#campaignDaily').textContent(),/No completed/);
   await desk.locator('#campaignOverall').click();
   await desk.locator('[data-campaign-strategy="signalFirstReserve"]').click();assert.match(await desk.locator('#campaignRouteLog').textContent(),/Signal-first/);
   await desk.locator('#campaignPair').selectOption('');
   await desk.locator('#campaignBatchEstimate').click();await desk.locator('#campaignBatchText').filter({hasText:'1 cached · 3 new downloads'}).waitFor();
   acceptDialog=false;await desk.locator('#campaignBatchDownload').click();assert.equal(actions.includes('futuresBatchStep'),false);acceptDialog=true;
   await desk.locator('#campaignOpen').click();
   await desk.locator('#campaignProgress').filter({hasText:'1 completed'}).waitFor();
   assert.equal(actions.filter(a=>a==='futuresReplay').length,2);
   await page.screenshot({path:'test-screenshots/campaign-'+viewport.width+'.png'});
   const exported=page.waitForEvent('download');await desk.locator('#campaignExport').click();
   const download=await exported,report=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
   assert.equal(report.study.id,'mock-study-2');assert.equal(report.study.tickSettings.atrMin,8);assert.equal(report.study.window,'midday');assert.equal(report.study.expectancyPolicies.expectancyLong.minSessions,50);assert.equal(report.study.portfolios.find(p=>p.id==='noTrade').overall.netPnl,0);assert.equal(report.study.portfolios.find(p=>p.id.endsWith('Reserve')).overall.protectedReserve,10);
   await desk.locator('#campaignSaved').selectOption('mock-study-1');await desk.locator('#campaignOpen').click();
   await desk.locator('#campaignTickSnapshot').filter({hasText:'ATR 12–32 ticks'}).waitFor();
   assert.match(await desk.locator('#campaignProgress').innerText(),/1 completed/);assert.equal(actions.filter(a=>a==='futuresReplay').length,2);
   // Simulate a legacy report lacking a tick snapshot. It must not be relabeled as Preset A.
   const legacy=structuredClone(studies.get('mock-study-2'));legacy.id='mock-legacy';legacy.modelRevision='v75-model1-r4';legacy.editable=false;delete legacy.tickSettings;delete legacy.window;legacy.portfolios=legacy.portfolios.filter(p=>!p.id.startsWith('regime')&&!p.id.startsWith('signalFirst')&&!p.id.startsWith('expectancy')&&p.id!=='noTrade'&&p.id!=='vwapBounceLimit');delete legacy.limitExperiment;delete legacy.dailyReset;delete legacy.expectancyPolicies;legacy.sessions=legacy.sessions.map(s=>({...s,start:s.date+'T14:30:00.000Z',end:s.date+'T16:30:00.000Z'}));
   studies.set(legacy.id,legacy);
   await desk.locator('#campaignRefresh').click();await desk.locator('#campaignSaved option[value="mock-legacy"]').waitFor({state:'attached'});
   await desk.locator('#campaignListNote').filter({hasText:'3 / 50 saved studies'}).waitFor();
   await desk.locator('#campaignSaved').selectOption('mock-legacy');await desk.locator('#campaignOpen').click();
   await desk.locator('#campaignRevision').filter({hasText:'v75-model1-r4'}).waitFor();
   assert.equal(await desk.locator('#campaignLimitExperiment').isVisible(),false);
   assert.match(await desk.locator('#campaignTickSnapshot').innerText(),/ATR 8–24 ticks, 1.5× ATR/);
   assert.equal(await desk.locator('#campaignEstimate').isDisabled(),true);
   const bulkDownload=page.waitForEvent('download');await desk.locator('#campaignExportAll').click();
   const bulk=await bulkDownload,all=JSON.parse(fs.readFileSync(await bulk.path(),'utf8'));
   assert.match(bulk.suggestedFilename(),/^TraderPrep-All-Studies-.*\.json$/);assert.equal(all.studyCount,3);
   assert.deepEqual(all.studies.map(r=>r.id).sort(),['mock-legacy','mock-study-1','mock-study-2']);
   assert.equal(all.studies.find(r=>r.id==='mock-legacy').tickSettings.atrMin,8);
   assert.equal(all.studies.find(r=>r.id==='mock-study-1').tickSettings.atrMin,12);
   assert.equal(actions.filter(a=>a==='futuresRunsExport').length,1);assert.equal(actions.filter(a=>a==='futuresReplay').length,2);
   await desk.locator('#campaignExportNote').filter({hasText:'3 saved studies'}).waitFor();
   await desk.locator('#futuresSingleTab').click();await desk.locator('#futuresEstimate').click();await desk.locator('#futuresQuoteText').filter({hasText:'zero new downloads'}).waitFor();
   assert.match(await desk.locator('#futuresDownload').innerText(),/cached data/);
   await desk.locator('#futuresDownload').click();await desk.locator('#futuresComparisonNote').filter({hasText:'cached data, no new download'}).waitFor();
   assert.match(await desk.locator('#futuresBudget').innerText(),/2 \/ 1000 downloads/);
   await desk.locator('#futuresCampaignTab').click();
   await desk.locator('#campaignCount').selectOption('100');
   await desk.locator('#campaignCreate').click();
   await desk.locator('#campaignProgress').filter({hasText:'100 remaining'}).waitFor();
   assert.match(await desk.locator('#campaignTitle').textContent(),/100 sessions/);
   await desk.locator('#campaignBatchEstimate').click();
   await desk.locator('#campaignBatchText').filter({hasText:'30 of 100 remaining sessions'}).waitFor();
   assert.match(await desk.locator('#campaignBatchText').textContent(),/1 cached · 29 new downloads/);
   assert.match(await desk.locator('#campaignBatchText').textContent(),/0.580000 USD/);
   acceptDialog=false;await desk.locator('#campaignBatchDownload').click();
   assert.equal(actions.includes('futuresBatchStep'),false);
   acceptDialog=true;
   const replayCount=actions.filter(a=>a==='futuresReplay').length;
   await desk.locator('#campaignForwardCreate').click();
   await desk.locator('#campaignTitle').filter({hasText:'Forward US open'}).waitFor();
   assert.equal(await desk.locator('#campaignRanking button').count(),4);
   assert.match(await desk.locator('#campaignForwardVerdict').innerText(),/Pending/);
   const forwardMetrics=await desk.locator('#campaignForwardMetrics').innerText();
   assert.match(forwardMetrics,/Strict VWAP bounce · Pending/);
   assert.match(forwardMetrics,/SMA \+ ATR · Pending/);
   assert.match(forwardMetrics,/2\.5 SE/);
   assert.match(forwardMetrics,/secondary validation/);
   assert.match(forwardMetrics,/No trade · full study benchmark/);
   assert.match(await desk.locator('#campaignNext').innerText(),/24-hour historical-data delay/);
   assert.equal(await desk.locator('#campaignEstimate').isDisabled(),true);
   assert.equal(await desk.locator('#campaignSkip').isDisabled(),true);
   assert.equal(await desk.locator('#campaignBatchEstimate').isVisible(),false);
   assert.equal(await desk.locator('#campaignPairRow').isVisible(),false);
   assert.equal(await desk.locator('#campaignForwardCreate').isDisabled(),true);
   assert.equal(await desk.locator('#campaignLimitExperiment').isVisible(),false);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,replayCount);
   await desk.locator('#campaignSaved').selectOption('mock-study-2');await desk.locator('#campaignOpen').click();
   await desk.locator('#campaignLimitExperiment').waitFor({state:'visible'});
   assert.equal(await desk.locator('#campaignForwardReport').isVisible(),false);
   assert.equal(await desk.locator('#campaignRanking button').count(),19);
   assert.equal(await desk.locator('#campaignBatchEstimate').isVisible(),true);

   await desk.locator('#futuresArchiveTab').click();await desk.locator('#futuresCacheToggle').click();await desk.locator('#futuresCacheStatus').filter({hasText:'Retention disabled'}).waitFor();

   automation=true;
   await desk.locator('#futuresCacheCheck').click();await desk.locator('#futuresToolsTab').click();
   await desk.locator('#campaignCount').selectOption('1000');
   await desk.locator('#campaignProduct').selectOption('MNQ');
   await desk.locator('#campaignCreate').click();
   await desk.locator('#campaignProgress').filter({hasText:'1000 remaining'}).waitFor();
   await desk.locator('#studyState').filter({hasText:'Ready for authorization'}).waitFor();
   assert.equal(await desk.locator('#campaignBatchEstimate').isVisible(),false);
   await desk.locator('#studyAllowance').fill('0');
   acceptDialog=false;await desk.locator('#studyAuthorize').click();
   assert.equal(actions.includes('futuresStudyAuthorize'),false);
   acceptDialog=true;await desk.locator('#studyAuthorize').click();
   await desk.locator('#studyState').filter({hasText:'31/1000 completed'}).waitFor();
   assert.equal(await desk.locator('#campaignEstimate').isDisabled(),true);
   await desk.locator('#studyPause').click();
   await desk.locator('#studyState').filter({hasText:'Paused'}).waitFor();
   await desk.locator('#studyResume').click();
   await desk.locator('#studyState').filter({hasText:'Running'}).waitFor();
   assert.equal(actions.filter(a=>a==='futuresStudyAuthorize').length,1);
   assert.equal(actions.filter(a=>a==='futuresReplay').length,replayCount);

   await page.locator('[data-page="settings"]').click();await desk.locator('#settingsPage').waitFor({state:'visible'});
   await desk.locator('#practice').click();await desk.locator('#demoBanner').waitFor({state:'visible'});
   await page.locator('#paperOnly').filter({hasText:'DEMO'}).waitFor();
   await page.screenshot({path:'test-screenshots/demo-'+viewport.width+'.png'});
   assert.ok(actions.includes('status')&&actions.includes('decisions'));
   await page.locator('[data-page="lab"]').click();await desk.locator('#futuresLabPage').waitFor({state:'visible'});assert.equal(await desk.locator('#futuresEstimate').isDisabled(),true);assert.equal(await desk.locator('#futuresResults').isVisible(),false);assert.equal(await desk.locator('#campaignRun').isVisible(),false);assert.equal(await desk.locator('#campaignCreate').isDisabled(),true);assert.equal(await desk.locator('#campaignExportAll').isDisabled(),true);
   await desk.locator('#futuresPracticeTab').click();
   await desk.locator('#practicePanel').waitFor({state:'visible'});
   await desk.locator('#manualPracticeTab').click();
   assert.equal(await desk.locator('#practiceRun').isDisabled(),false);
   const practiceRequestCount=actions.length;
   await desk.locator('#practiceRun').click();
   await desk.locator('#practiceStatus').filter({hasText:'Completed · synthetic'}).waitFor({timeout:60000});
   assert.match(await desk.locator('#practiceResults').innerText(),/100/);
   assert.equal(await desk.locator('#practiceResults details').count(),4);
   assert.equal(actions.length,practiceRequestCount);
   const outside=await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1?[]:Array.from(document.querySelectorAll('body *')).filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1}).map(e=>({tag:e.tagName,id:e.id,cls:String(e.className),right:Math.round(e.getBoundingClientRect().right)})).slice(0,15));
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Simulator must fit mobile viewport: '+JSON.stringify(outside));
   await page.screenshot({path:'test-screenshots/practice-'+viewport.width+'.png'});
   await desk.locator('#adaptiveTab').click();
   assert.equal(await desk.locator('#adaptiveRun').isDisabled(),false);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Adaptive mode fits viewport');
   await desk.locator('#adaptiveRun').click();await desk.locator('#adaptiveStop').click();
   assert.match(await desk.locator('#adaptiveStatus').innerText(),/Stopped/);
   assert.equal(actions.length,practiceRequestCount);
   if(viewport.width>500){
    await desk.locator('#adaptiveRun').click();
    await desk.locator('#adaptiveStatus').filter({hasText:'Completed · synthetic adaptive'}).waitFor({timeout:120000});
    assert.match(await desk.locator('#adaptiveResults').innerText(),/Evidence-gated selector/);
    assert.equal(await desk.locator('#adaptiveExport').isVisible(),true);
    assert.equal(actions.length,practiceRequestCount);
   }

   await desk.locator('#regimeTab').click();
   assert.equal(await desk.locator('#regimeRun').isDisabled(),false);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Regime mode fits viewport');
   await desk.locator('#regimeRun').click();await desk.locator('#regimeStop').click();
   assert.match(await desk.locator('#regimeStatus').innerText(),/Stopped/);
   assert.equal(actions.length,practiceRequestCount);
   if(viewport.width>500){
    await desk.locator('#regimeRun').click();
    await desk.locator('#regimeStatus').filter({hasText:'Completed · synthetic regime'}).waitFor({timeout:120000});
    assert.match(await desk.locator('#regimeResults').innerText(),/Primary verdict/);
    assert.equal(await desk.locator('#regimeExport').isVisible(),true);
    assert.equal(actions.length,practiceRequestCount);
   }

   await desk.locator('#diagnosticTab').click();
   assert.equal(await desk.locator('#diagnosticRun').isDisabled(),false);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Diagnostics fit viewport');
   await desk.locator('#diagnosticRun').click();await desk.locator('#diagnosticStop').click();
   assert.match(await desk.locator('#diagnosticStatus').innerText(),/Stopped/);
   assert.equal(actions.length,practiceRequestCount);
   if(viewport.width>500){
    await desk.locator('#diagnosticRun').click();
    await desk.locator('#diagnosticStatus').filter({hasText:'Completed · synthetic strategy diagnostics'}).waitFor({timeout:120000});
    assert.match(await desk.locator('#diagnosticResults').innerText(),/Calibration/);
    assert.match(await desk.locator('#diagnosticResults').innerText(),/Entry quality/);
    assert.equal(await desk.locator('#diagnosticExport').isVisible(),true);
    assert.equal(actions.length,practiceRequestCount);
   }

   await desk.locator('#hypothesisTab').click();
   assert.equal(await desk.locator('#hypothesisRun').isDisabled(),false);
   assert.ok(await page.frames().find(f=>f.parentFrame()).evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Hypotheses fit viewport');
   await desk.locator('#hypothesisSessions').selectOption('100');
   await desk.locator('#hypothesisRun').click();await desk.locator('#hypothesisStop').click();
   assert.match(await desk.locator('#hypothesisStatus').innerText(),/Stopped/);
   assert.equal(actions.length,practiceRequestCount);
   if(viewport.width>500){
    await desk.locator('#hypothesisRun').click();
    await desk.locator('#hypothesisStatus').filter({hasText:'Completed · frozen synthetic hypotheses'}).waitFor({timeout:120000});
    assert.match(await desk.locator('#hypothesisResults').innerText(),/Hypothesis verdict/);
    assert.match(await desk.locator('#hypothesisResults').innerText(),/Shuffled/);
    assert.equal(await desk.locator('#hypothesisExport').isVisible(),true);
    assert.equal(actions.length,practiceRequestCount);
   }

   assert.ok(actions.every(a=>['status','decisions','futuresAIComparisonStatus','futuresAIComparisonAdvance','labReplay','labForward','stockHistoryWeek','stockHistoryCacheWeek','stockOpenStatus','stockOpenRegister','stockOpenHistory','stockOpenArchive','futuresStatus','futuresCacheConfigure','futuresQuote','futuresReplay','futuresRuns','futuresRunsExport','futuresRunCreate','futuresRunGet','futuresRunQuote','futuresBatchQuote','futuresRunSkip','futuresStudyStatus','futuresStudyAuthorize','futuresStudyPause','futuresStudyResume','futuresDiscoveryStatus','futuresDirectorStatus','futuresDirectorV2Status','futuresDirectorV2Start','futuresResearchAudit','futuresResearchPlanStatus','futuresResearchPlanRegister','futuresResearchForwardStatus','futuresResearchForwardActivate','futuresResearchForwardCancel','futuresResearchForwardAudit','futuresResearchCollectionStatus','futuresResearchCollectionAuthorize','futuresResearchCollectionPause'].includes(a)));
   assert.deepEqual(errors,[]);
   await context.close();console.log('Browser smoke passed: '+viewport.width+'px');
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
