const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'),paper=fs.readFileSync('paper.html','utf8'),js=fs.readFileSync('paper.js','utf8');
test('V72 preserves source IDs and includes persistent nav and a shared theme',()=>{
 for(const id of ['autopilotPage','historyModal','lab','settingsPage','globalSafety','stop','reconcilePending','confirmAbsent','retryExit','releaseFlat','adopt','login','pass','demoBanner','jFillCounts']){
  assert.equal((paper.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 }
 for(const page of ['markets','autopilot','journal','lab','settings'])assert.ok(html.includes('data-page="'+page+'"'));
 assert.match(html,/<style id="workspaceStyles">/);assert.match(paper,/href="theme.css"/);
 assert.match(js,/change\(true\);\nfor\(const \[i,b\]/);
 assert.match(js,/if\(change\(false\)\)navigate\('autopilot'\)/);
 assert.match(js,/buy decisions/);
 assert.doesNotMatch(paper,/<dialog/);
});
test('all directly referenced desk elements exist exactly once',()=>{
 const ids=[...js.matchAll(/\$\('([^']+)'\)/g)].map(m=>m[1]);
 for(const id of new Set(ids))assert.equal((paper.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
});
test('shell routes keep one authenticated frame, validate message sender and warn before disconnect',()=>{
 const script=html.match(/<!-- desk:start -->\s*<script>([\s\S]*?)<\/script>/)[1];
 const events={},messages=[],attrs={};let attaches=0,prompts=0,allowLeave=false;
 const origin='https://test.example',location={origin,hash:'#paper'};
 const frame={isConnected:false,contentWindow:{postMessage:(msg,target)=>messages.push({page:msg.page,target})},remove(){this.isConnected=false}};
 const links=['markets','autopilot','journal','lab','settings'].map(page=>({dataset:{page},setAttribute(k,v){attrs[page]=v},removeAttribute(){delete attrs[page]}}));
 const banner={},label={dataset:{}};
 const document={getElementById:id=>id==='deskReturn'?banner:label,createElement:()=>frame,querySelectorAll:()=>links,body:{dataset:{},append(f){attaches++;f.isConnected=true}},documentElement:{style:{}}};
 const window={addEventListener:(k,f)=>{events[k]=f},removeEventListener:k=>{delete events[k]},scrollTo(){}};
 vm.runInNewContext(script,{document,window,location,confirm:()=>{prompts++;return allowLeave}});
 const receive=(data,source=frame.contentWindow,from=origin)=>events.message({data,source,origin:from});
 const go=hash=>{location.hash=hash;events.hashchange()};
 assert.equal(attaches,1);receive({type:'traderprep:ready'});
 assert.equal(messages.at(-1).page,'autopilot');
 go('#journal');go('#lab');go('#settings');assert.equal(attaches,1);assert.equal(messages.at(-1).page,'settings');
 receive({type:'traderprep:navigate',page:'autopilot'},{});
 assert.equal(location.hash,'#settings');
 receive({type:'traderprep:navigate',page:'autopilot'},frame.contentWindow,'https://wrong.example');
 assert.equal(location.hash,'#settings');
 receive({type:'traderprep:navigate',page:'unknown'});assert.equal(location.hash,'#settings');
 receive({type:'traderprep:supervision',required:true});
 go('#markets');assert.equal(prompts,1);assert.equal(location.hash,'#settings');assert.equal(frame.isConnected,true);
 assert.equal(typeof events.beforeunload,'function');let prevented=false;events.beforeunload({preventDefault(){prevented=true}});assert.equal(prevented,true);
 allowLeave=true;go('#markets');assert.equal(frame.isConnected,true);assert.equal(frame.hidden,true);assert.equal(frame.inert,true);assert.equal(banner.hidden,false);assert.equal(document.body.dataset.workspace,'markets');assert.equal(attrs.markets,'page');
 go('#paper');assert.equal(attaches,1);assert.equal(frame.hidden,false);assert.equal(frame.inert,false);assert.equal(banner.hidden,true);assert.equal(messages.at(-1).page,'autopilot');
 receive({type:'traderprep:mode',mode:'demo'});assert.equal(label.textContent,'DEMO');
 receive({type:'traderprep:supervision',required:false});assert.equal(events.beforeunload,undefined);
});
test('desk page switching validates destination, discards review ticket and never invokes a trade',()=>{
 const source=js.slice(js.indexOf('function showPage(page)'),js.indexOf('function connectionUI()'));
 const nodes=Object.fromEntries(['autopilotPage','historyModal','lab','settingsPage','pageTitle','refresh','recoveryPanel'].map(id=>[id,{}]));
 let clears=0,loads=0,reports=0;
 const get=Function('$','clearTicket','loadSelectedLab','openJournal','document','window',`let currentPage='autopilot',ready=true,labSeq=0,jSeq=0,selection=null,returnToLab=false,returnToJournal=false;const pages={autopilot:['autopilotPage','Autopilot'],journal:['historyModal','Journal'],lab:['lab','Strategy Lab'],settings:['settingsPage','Settings']};${source};return showPage`)(id=>nodes[id],()=>clears++,()=>loads++,()=>reports++,{}, {scrollTo(){}});
 get('journal');assert.equal(nodes.autopilotPage.hidden,true);assert.equal(nodes.historyModal.hidden,false);assert.equal(clears,1);assert.equal(reports,1);
 get('lab');assert.equal(loads,1);assert.equal(nodes.lab.hidden,false);
 get('settings');assert.equal(nodes.settingsPage.hidden,false);assert.equal(nodes.refresh.hidden,true);assert.equal(nodes.recoveryPanel.open,false);
 get('bogus');assert.equal(nodes.settingsPage.hidden,false);
});

test('priority position and stop precede detailed monitor, with version in Settings',()=>{
 assert.ok(paper.indexOf('id="positions"')<paper.indexOf('id="monitorPanel"'));
 assert.ok(paper.indexOf('id="protection"')<paper.indexOf('id="monitorPanel"'));
 assert.match(paper,/<details id="monitorDetails">/);
 assert.ok(paper.indexOf('id="deskBuild"')>paper.indexOf('id="settingsPage"'));
 assert.match(paper,/<button id="refresh" hidden>/);
});

test('workspace CSS ships with HTML and cannot be mixed with an older service worker stylesheet',()=>{
 const css=html.match(/<style id="workspaceStyles">\n([\s\S]*?)\n<\/style>/)[1];
 assert.equal(css,fs.readFileSync('theme.css','utf8')+'\n'+fs.readFileSync('style.css','utf8'));
 const head=html.slice(0,html.indexOf('</head>'));
 assert.doesNotMatch(head,/href="(?:theme|style)\.css"/);
 assert.match(css,/#workspaceNav a svg\{width:20px;height:20px/);
});

test('V73 version and futures lab controls exist; futures download is explicitly authorized',()=>{
 assert.match(html,/id="appVersion">v79\.1/);
 assert.match(paper,/id="futuresLabPage">/);
 assert.match(paper,/id="futuresArchivePanel" hidden/);assert.match(paper,/id="futuresToolsPanel" hidden/);assert.match(paper,/id="stockLabPage" hidden/);
 assert.match(paper,/id="futuresDownload" class="primary" disabled/);
 const run=js.slice(js.indexOf('async function runFuturesReplay'),js.indexOf("$('stockLabTab').onclick"));
 assert.ok(run.indexOf('if(!confirm(')<run.indexOf("api('futuresReplay'"));
 assert.match(run,/confirm:true/);
 assert.doesNotMatch(run,/perform\(|api\('start'|api\('confirm'/);
});

test('V74 comparison is labeled with no AI claim and Central time helpers',()=>{
 assert.match(paper,/id="futuresRanking"/);
 assert.match(paper,/id="futuresStartCT"/);
 assert.match(paper,/id="futuresEndCT"/);
 assert.match(js,/AI Autopilot not simulated/);
 assert.match(js,/d\.comparisonVersion!==1/);
});

test('multi-day study preserves explicit paid approval and separates validation',()=>{
 assert.match(paper,/id="campaignDownload" class="primary" disabled/);
 assert.match(paper,/id="campaignValidation"/);
 const run=js.slice(js.indexOf('async function downloadCampaign'),js.indexOf('async function skipCampaign'));
 assert.ok(run.indexOf('if(!confirm(')<run.indexOf("campaignRequest('futuresReplay'"));
 assert.match(run,/confirm:true/);
 assert.doesNotMatch(run,/perform\(|api\('start'|api\('confirm'/);
});

test('daily download limit is reported by backend rather than hardcoded',()=>{
 assert.match(js,/d\.limits\?\.maxDownloadsPerDay/);
 assert.doesNotMatch(js,/\/ 5 downloads/);
});

test('VWAP bounce replaces breakout for new runs and legacy studies remain readable',()=>{
 assert.match(js,/const revision5CampaignIds=\['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','crt','momentum','adaptive'\]/);
 assert.match(js,/legacyCampaignIds/);
 assert.match(js,/writable=campaignRun\?\.editable===true/);
 assert.match(js,/strategyRevision:9/);
});

test('batch requires explicit approval and stops after current request; capital and deletion are explicit',()=>{
 const run=js.slice(js.indexOf('async function runBatch'),js.indexOf('async function skipCampaign'));
 assert.ok(run.indexOf('if(!confirm(')<run.indexOf("api('futuresBatchStep'"));
 assert.match(run,/batchStop/);assert.match(run,/confirm:true/);assert.match(run,/batchNext!==index\+1/);
 assert.match(paper,/id="campaignCapital"/);assert.match(paper,/id="campaignBatchStop"/);
 assert.match(js,/futuresRunDelete'[^\n]*confirm:true/);
});

test('tick editor snapshots settings for new studies and keeps approved quote settings',()=>{
 for(const key of ['fixedStop','fixedTarget','atrMin','atrMax','atrMultiplier','atrRewardRatio','crtMaxStop','crtMaxTarget'])assert.ok(paper.includes('id="tick_'+key+'"'));
 assert.match(js,/tickSettings:\{\.\.\.tickSettings\}/);
 assert.match(js,/sameTickSettings\(q\.tickSettings,r\.tickSettings\)/);
 assert.match(js,/sameTickSettings\(a\.tickSettings/);
 assert.match(js,/localStorage\.setItem\(tickStorageKey/);
});

test('V75.5 migrates defaults without modifying old studies, supports pairing and derived exports',()=>{
 assert.match(js,/atrMin:12,atrMax:32,atrMultiplier:2/);
 assert.match(js,/tickSettings\.v2/);
 assert.match(paper,/id="tick_maxDailyLoss"/);assert.match(paper,/id="tick_maxTrades"/);
 for(const id of ['campaignPair','campaignExport','campaignExitReasons','campaignMfe','campaignMae','campaignAverageWin','campaignAverageLoss'])assert.ok(paper.includes('id="'+id+'"'));
 assert.match(js,/pairedRunId/);assert.match(js,/q\.pairedTickSettings/);assert.match(js,/Identical shared downloads/);
 assert.match(js,/downloadStudyJSON\(\{exportVersion:1/);
});

test('legacy reports with no stored tick settings fall back to original preset',()=>{
 assert.match(js,/\['v75-model1-r5','v76-model1-r6','v76-model1-r7','v76-model1-r8','v76-model1-r9'\]\.includes\(r\.modelRevision\)\?\(r\.tickSettings\?\?tickDefaults\):\{\.\.\.originalTickDefaults,\.\.\.r\.tickSettings\}/);
 assert.match(js,/campaignRun=r;clearCampaignQuote\(\);rememberCampaign\(r\)/);
});


test('bulk export is separate from paid data approvals and validates all reports before creating one JSON file',()=>{
 assert.match(paper,/id="campaignExportAll" disabled/);
 const source=js.slice(js.indexOf('async function exportAllStudies()'),js.indexOf("$('campaignExportAll').onclick"));
 assert.match(source,/campaignRequest\('futuresRunsExport'/);assert.match(source,/d\.studies\.map\(normalizeStudyReport\)/);
 assert.match(source,/studyCount:count,studies/);assert.match(source,/TraderPrep-All-Studies-/);
 assert.doesNotMatch(source,/futuresReplay|futuresQuote|futuresBatchStep|confirm:true/);
});

test('V76 selector and protected reserve stay research-only and are shown with window and route provenance',()=>{
 for(const id of ['campaignWindow','campaignReserve','campaignWorking','campaignProtected','campaignRoutes','campaignRouteLog','futuresReserve'])assert.ok(paper.includes('id="'+id+'"'));
 assert.match(js,/revision6CampaignIds=\[\.\.\.revision5CampaignIds,'regime','regimeReserve'\]/);
 assert.match(js,/window:\$\('campaignWindow'\)\.value/);
 assert.match(js,/x\.end-x\.workingCapital-x\.protectedReserve/);
 assert.match(js,/routeText\(t\.route\)/);
 assert.match(paper,/fixed, untrained hypotheses/);
 assert.match(paper,/reserves never fund new trades/);
});

test('V76.1 cache opt-in, honest free/paid labels, explicit approval and signal-first routing',()=>{
 assert.match(paper,/id="futuresCacheToggle" disabled/);
 assert.match(js,/api\('futuresCacheConfigure',\{strategyRevision:9,enabled,confirm:true\}/);
 assert.match(js,/cachedCount=q.items.filter/);
 assert.match(js,/zero new downloads/);
 assert.match(js,/revision7CampaignIds=\[\.\.\.revision6CampaignIds,'signalFirst','signalFirstReserve'\]/);
 assert.match(js,/candidate_.*_./);
 assert.match(paper,/net reward\/risk below 1.25/);
});

test('V76.2 capacity is visible, preserves revision 7, and bounds approval to the next 30 dates',()=>{
 assert.match(html,/id="appVersion">v79\.1/);
 for(const count of [50,75,100])assert.match(paper,new RegExp('<option value="'+count+'">'+count+' sessions'));
 assert.match(paper,/\$1\.00 per UTC day/);
 assert.match(js,/studyCounts=\[5,10,20,30,50,75,100,250,500,750,1000\],batchSize=30/);
 assert.match(js,/q\.items\.length!==Math\.min\(batchSize,remaining\.length\)/);
 assert.match(js,/q\.total>1/);
 assert.match(js,/q\.strategyRevision!==9/);
 assert.match(js,/x\.campaign\?\.runId===r\.id/);
 assert.match(js,/Estimate the next batch to continue/);
});

test('V76.3 distinguishes daily-reset evidence from carried equity and shows the causal selector',()=>{
 assert.match(html,/id="appVersion">v79\.1/);
 assert.match(paper,/Sum of session P&amp;L, not an account balance/);
 assert.match(paper,/30-session lookback \/ 20-session minimum with 1, 2 or 2.5/);
 assert.match(paper,/60-session lookback \/ 50-session minimum with 2 SE/);
 assert.match(paper,/no-trade benchmark stays at the starting fictional equity/);
 assert.match(js,/revision8CampaignIds=\[\.\.\.revision7CampaignIds,'expectancy','expectancyReserve','expectancyConservative','expectancyStrict','expectancyLong','noTrade'\]/);
 assert.match(js,/r\.modelRevision==='v76-model1-r7'\?revision7CampaignIds/);
 assert.match(js,/const ids=revision7CampaignIds/);
 assert.match(js,/function renderDailyReset\(r\)/);
 assert.match(js,/r\.modelRevision==='v76-model1-r8'/);
 assert.match(js,/s\.walkForward\?\.\[id\]/);
 assert.match(js,/expectancyPolicies/);
 assert.match(paper,/id="campaignWalkPolicy"/);
});

test('V76.4 marks the registered limit variant separately from exploratory results',()=>{
 assert.match(js,/campaignIds=\[\.\.\.revision8CampaignIds,'vwapBounceLimit'\]/);
 assert.match(js,/r\.modelRevision==='v76-model1-r8'\?revision8CampaignIds/);
 assert.match(js,/renderLimitExperiment\(r\)/);
 assert.match(paper,/Registered limit-entry experiment · validation only/);
 assert.match(paper,/at least 20 closed validation trades/);
 assert.match(paper,/No favorable gap improvement or target credit on the fill candle/);
 assert.match(paper,/June 12, 2026/);
 assert.match(js,/Same fills, higher costs only/);
});

test('V76.5 registers a locked future open plan without data requests; existing studies remain supported',()=>{
 assert.match(html,/id="appVersion">v79\.1/);
 assert.match(paper,/US-open forward study/);
 assert.match(paper,/delayed prospective historical simulation, not live trading/);
 assert.match(js,/forwardAvailable=d\.forwardStudyVersion===1/);
 assert.match(js,/campaignRequest\('futuresRunCreate',\{mode:'forwardOpen'\}/);
 assert.match(js,/forwardIds=\['vwapBounce','adaptive','expectancyConservative','noTrade'\]/);
 assert.match(js,/Date\.now\(\)>=Date\.parse\(next\.end\)\+86400000/);
 assert.match(js,/\$\('campaignBatchEstimate'\)\.hidden=forward/);
 assert.match(js,/renderForwardOpen\(r\)/);
});

test('forward primary assessments use both fixed rules across all prospective sessions; selector is secondary',()=>{
 assert.match(paper,/at least 90 of 100 planned sessions and 20 closed trades/);
 assert.match(paper,/mean daily P&amp;L minus 2.5 sample SE/);
 assert.match(paper,/secondary selector/);
 assert.match(js,/rule.phase!=='overall'/);
 assert.match(js,/rule.sePenalty!==2.5/);
 assert.match(js,/x.fixedAssessments/);
 assert.match(js,/No trade · full study benchmark/);
 assert.match(js,/Selector · secondary validation/);
});

test('V76.7 stock open experiment requires confirmation and never submits orders',()=>{
 assert.match(paper,/id="stockOpenRegister" class="primary" disabled/);
 assert.match(paper,/id="stockOpenAI" disabled/);
 const block=js.slice(js.indexOf('// Prospective one-day SPY'),js.indexOf('async function loadLab'));
 assert.match(block,/confirm\('Register/);assert.match(block,/stockOpenRegister',{confirm:true,includeAI}/);
 assert.doesNotMatch(block,/api\('(?:start|confirm|buy|sell)'/);
});

test('stock open decision journal distinguishes unrecorded minutes, filters and exports only recorded metadata',()=>{
 assert.match(paper,/id="stockOpenJournalPortfolio"/);
 assert.match(paper,/id="stockOpenJournalFilter"/);
 assert.match(js,/unrecorded \(no inferred reasons\)/);
 assert.match(js,/Earlier V76.6 observations cannot be reconstructed/);
 assert.match(js,/d.aiReason/);
 assert.match(js,/traderprep-stock-journal-/);
});

test('journal incremental sync retains earlier rows, corrects latest row and resets across registrations',()=>{
 const merge=Function('return '+js.slice(js.indexOf('function mergeStockOpenStatus('),js.indexOf('function stockOpenRender(')))();
 const base={study:{date:'2026-12-21',registeredAt:1,journal:[{code:'first'},{code:'pending'}]}};
 const update={study:{date:'2026-12-21',registeredAt:1,journal:[{code:'hold'},{code:'next'}]},journalSync:{offset:1,total:3}};
 assert.deepEqual(merge(base,update).study.journal,[{code:'first'},{code:'hold'},{code:'next'}]);
 assert.throws(()=>merge(base,{...update,study:{...update.study,date:'2026-12-22'}}));
 assert.throws(()=>merge(base,{...update,journalSync:{offset:1,total:4}}));
 assert.deepEqual(merge(base,{study:{date:'2026-12-22',registeredAt:2,journal:[]},journalSync:{offset:0,total:0}}).study.journal,[]);
 assert.match(paper,/id="stockOpenHistoryOpen"/);assert.match(js,/stockOpenArchive/);
});

test('V77 autonomous cached discovery is explicitly separate and controllable',()=>{
 for(const id of ['discoveryPanel','discoveryStatus','discoveryStart','discoveryPause','discoveryResume','discoveryCancel','discoveryResults'])assert.ok(paper.includes('id="'+id+'"'));
 assert.match(paper,/No new data or AI-provider requests/);
 assert.match(js,/futuresDiscoveryStatus/);
 assert.match(js,/discoveryVersion:1,confirm:true/);
 assert.match(paper,/never places orders/);
});

test('V77.1 director exposes training, cost and control status separately from V77',()=>{
 for(const id of ['directorPanel','directorStatus','directorBudget','directorStart','directorPause','directorResume','directorCancel','directorResults'])assert.ok(paper.includes('id="'+id+'"'));
 assert.match(js,/futuresDirectorStatus/);
 assert.match(js,/directorVersion:1,confirm:true/);
 assert.match(paper,/No new data downloads or broker orders/);
});

test('V77.2 expanded director preserves archive and requires explicit new allowance',()=>{
 for(const id of ['directorV2Panel','directorV2Status','directorV2Budget','directorV2Allowance','directorV2Start','directorV2Pause','directorV2Resume','directorV2Cancel','directorV2Results','directorV2Sources','directorPanel'])assert.ok(paper.includes('id="'+id+'"'));
 assert.match(paper,/<option value="0">Cache only/);assert.match(js,/directorVersion:2,confirm:true/);
 assert.match(js,/futuresDirectorV2Start/);assert.match(js,/Completed-round candidate/);assert.match(js,/Current round \(provisional\)/);
 assert.match(js,/gross proxy/);assert.match(js,/avg MAE/);assert.match(js,/avg MFE/);
});

test('V77.2 panel shows eligibility, resumable stops and separates evidence from trading limits',()=>{
 const {preflight,done}=JSON.parse(fs.readFileSync('tools/director-v2-fixture.json','utf8'));
 assert.equal(preflight.job,null);assert.deepEqual(preflight.preflight.markets.map(m=>[m.eligible,m.tradableShare['43.25']>.9]),[[true,true],[true,true]]);assert.equal(preflight.preflight.markets[1].tradableShare['18.5'],0);assert.match(paper,/id="directorV2MnqRisk"><option value="18\.5">/);assert.match(js,/You are approving a simulated MNQ loss/);assert.equal(done.job.products[0].result.outcome,'historical-candidate');
 assert.match(paper,/id="directorV2Risk"/);assert.match(js,/directorV2Stopped=\['paused','stalled','blocked'\]/);
 assert.match(js,/!directorV2Ready\(\)\.length/);assert.match(js,/will be left out of this campaign for good/);assert.match(js,/This does not change the trading limits/);
 const smoke=fs.readFileSync('tools/workspace-smoke.cjs','utf8');assert.equal(smoke.match(/'futuresDirectorV2Status','futuresDirectorV2Start','futuresResearchAudit','futuresResearchPlanStatus','futuresResearchPlanRegister','futuresResearchForwardStatus','futuresResearchForwardActivate','futuresResearchForwardCancel','futuresResearchForwardAudit','futuresResearchCollectionStatus','futuresResearchCollectionAuthorize','futuresResearchCollectionPause'\]/g).length,2);
});

test('research audit loads saved rows only, reconciles totals, and clears private data on disconnect',()=>{
 const block=js.slice(js.indexOf('// The trade journal only reads'),js.indexOf('// V77.4 research intelligence:'));
 assert.match(paper,/id="researchAuditPanel"/);
 assert.match(paper,/id="researchAuditExportAll"/);
 assert.match(js,/function resetFutures\(\)\{\s*resetResearchAudit\(\)/);
 assert.match(block,/export blocked/);
 const actions=[...block.matchAll(/api\('([^']+)'/g)].map(m=>m[1]);assert.deepEqual(new Set(actions),new Set(['futuresResearchAudit']));
 assert.match(block,/campaign:catalog|catalog.campaign.id/);
 assert.match(block,/scenario/);
});

test('MES AI comparison is read-only and aggregates completed windows',async()=>{
 const nodes=new Map(),rows=[],exports=[];
 const $=id=>{if(!nodes.has(id))nodes.set(id,{replaceChildren(){}});return nodes.get(id)};
 const context={$,
  api:async action=>{assert.equal(action,'futuresAIComparisonStatus');return {status:'running',cost:.001,reservedCents:1,sessions:[{decisions:[{}],result:[{arm:'A SMA',scenarios:[{slipTicks:1,net:10,trades:1,wins:1},{slipTicks:2,net:8}]}]},{decisions:[]}]};},
  item:(...args)=>rows.push(args),downloadStudyJSON:(...args)=>exports.push(args)};
 vm.runInNewContext(js.slice(js.lastIndexOf('let mesAIReport=null;')),context);
 await $('mesAIRefresh').onclick();assert.match($('mesAIStatus').textContent,/1\/2 sessions complete/);assert.equal(rows[0][2],'$10.00');
 $('mesAIExport').onclick();assert.equal(exports.length,1);
 context.api=async()=>{throw Error('Connect with your desk passcode.')};
 await $('mesAIRefresh').onclick();assert.equal($('mesAIExport').disabled,true);assert.match($('mesAIStatus').textContent,/Connect/);
});

test('MES launch is explicit and uses the authorized cloud action',async()=>{const nodes=new Map(),actions=[];const $=id=>{if(!nodes.has(id))nodes.set(id,{replaceChildren(){}});return nodes.get(id)};vm.runInNewContext(js.slice(js.lastIndexOf('let mesAIReport=null;')),{$,api:async action=>{actions.push(action);return {status:'running',sessions:[]}},item:()=>{},downloadStudyJSON:()=>{}});assert.equal(actions.length,0);await $('mesAIRun').onclick();assert.deepEqual(actions,['futuresAIComparisonAdvance','futuresAIComparisonStatus'])});

test('Luna matched comparison is explicit, separate, and exports its own results',async()=>{const nodes=new Map(),actions=[],exports=[];const $=id=>{if(!nodes.has(id))nodes.set(id,{replaceChildren(){}});return nodes.get(id)};vm.runInNewContext(js.slice(js.lastIndexOf('let mesLunaReport=null;')),{$,api:async action=>{actions.push(action);return {status:'running',sessions:[]}},item:()=>{},downloadStudyJSON:(...args)=>exports.push(args)});assert.equal(actions.length,0);await $('mesLunaRun').onclick();assert.deepEqual(actions,['futuresMESLunaAdvance','futuresMESLunaStatus']);$('mesLunaExport').onclick();assert.equal(exports[0][1],'TraderPrep-MES-Luna-comparison.json')});

test('score comparison is explicit and exports separate journal',async()=>{const nodes=new Map(),actions=[],exports=[];const $=id=>{if(!nodes.has(id))nodes.set(id,{replaceChildren(){}});return nodes.get(id)};vm.runInNewContext(js.slice(js.lastIndexOf('let mesScoreReport=null;')),{$,api:async action=>{actions.push(action);return {status:'running',sessions:[]}},item:()=>{},downloadStudyJSON:(...args)=>exports.push(args)});assert.equal(actions.length,0);await $('mesScoreRun').onclick();assert.deepEqual(actions,['futuresMESScoreAdvance','futuresMESScoreStatus']);$('mesScoreExport').onclick();assert.equal(exports[0][1],'TraderPrep-MES-Luna-scoring.json')});

test('repeat comparison is explicit and exports separate journal',async()=>{const nodes=new Map(),actions=[],exports=[];const $=id=>{if(!nodes.has(id))nodes.set(id,{replaceChildren(){}});return nodes.get(id)};vm.runInNewContext(js.slice(js.lastIndexOf('let mesScoreRepeatReport=null;')),{$,api:async action=>{actions.push(action);return {status:'running',sessions:[]}},item:()=>{},downloadStudyJSON:(...args)=>exports.push(args)});assert.equal(actions.length,0);await $('mesScoreRepeatRun').onclick();assert.deepEqual(actions,['futuresMESScoreRepeatAdvance','futuresMESScoreRepeatStatus']);$('mesScoreRepeatExport').onclick();assert.equal(exports[0][1],'TraderPrep-MES-Luna-scoring-repeat.json')});

test('Luna panels show saved failure reasons for old and new journals',async()=>{const attempts=[...Array.from({length:13},()=>({status:'complete',reservedCents:1})),{status:'failed_or_uncertain',reservedCents:1,failureStage:'score_validation'},{status:'failed_or_uncertain',reservedCents:1,failureStage:'transport',errorName:'TimeoutError',elapsedMs:18004},{status:'failed_or_uncertain',reservedCents:1,failureStage:'http',httpStatus:429},{status:'failed_or_uncertain',reservedCents:1,failureStage:'score_validation',rejection:'incomplete_response',incompleteReason:'max_output_tokens',usage:{output:160}},{status:'failed_or_uncertain',reservedCents:1}];for(const [marker,id] of [['let mesScoreReport=null;','mesScoreRefresh'],['let mesScoreRepeatReport=null;','mesScoreRepeatRefresh']]){const nodes=new Map(),rows=[];const $=k=>{if(!nodes.has(k))nodes.set(k,{replaceChildren(){}});return nodes.get(k)};vm.runInNewContext(js.slice(js.lastIndexOf(marker)),{$,api:async()=>({status:'blocked',sessions:[],attempts}),item:(target,...r)=>rows.push(r),downloadStudyJSON(){}});await $(id).onclick();assert.equal(rows.length,5);assert.equal(rows[4][0],'Failed request · decision 14');assert.equal(rows[4][1],'Response failed validation');assert.match(rows[3].join(' '),/timed out.*18\.0 s/);assert.match(rows[2][1],/429/);assert.match(rows[1].join(' '),/cut off.*token limit.*160 output tokens/);assert.equal(rows[0][1],'Cause not recorded')}});
