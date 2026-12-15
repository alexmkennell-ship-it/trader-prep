/* ---------------- Config ---------------- */
    const PROXY_RAW = 'https://script.google.com/macros/s/AKfycbztzwYcRxD3mQ2MgD99ubT3-nW-nQJiU-thNoUrdRuMkrTIF1LilnEyCbysHP6Z7HYf/exec?url=';

    /* ---- Custom Proxy + Fallbacks ---- */
    function getCustomProxy(){ return (localStorage.getItem('CUSTOM_PROXY')||'').trim(); }
    const PROXIES = [
      () => getCustomProxy(),
      () => PROXY_RAW,
      'https://api.allorigins.win/raw?url=' // public fallback
    ];
    function wrapUrl(u, idx){
      const p = PROXIES[idx];
      const v = (typeof p === 'function') ? p() : p;
      if(!v) return null;
      if(v.endsWith('?url=') || v.endsWith('%3Furl%3D')) return v + encodeURIComponent(u);
      return v + encodeURIComponent(u);
    }
    async function fetchWithFallback(url, type='json', timeout=10000, options={}){
      let lastErr=null, used='';
      for(let i=0;i<PROXIES.length;i++){
        const wrapped = wrapUrl(url, i);
        if(!wrapped) continue;
        let to;
        try{
          const c = new AbortController(); to = setTimeout(()=>c.abort('timeout'), timeout);
          const res = await fetch(wrapped, Object.assign({signal:c.signal, cache:'no-store'}, options||{}));
          if(!res.ok) throw new Error('HTTP '+res.status);
          used = ['custom','default','fallback'][i];
          const data = type==='json' ? await res.json() : await res.text();
          if(type==='json' && !data?.chart?.result?.[0]?.timestamp?.length) throw Error('Missing chart');
          return {ok:true, used, data};
        }catch(e){ lastErr=e; }finally{clearTimeout(to)}
      }
      return {ok:false, error:String(lastErr||'unknown'), used};
    }

    // Settings load/save + Test button
    const customProxyEl = document.getElementById('customProxy');
    const testBtn = document.getElementById('testFetch');
    const diagEl = document.getElementById('diag');
    (function setupSettings(){
      if(customProxyEl){ customProxyEl.value = getCustomProxy(); }
      const save = document.getElementById('saveKeys');
      if(save){
        save.addEventListener('click', ()=>{
          localStorage.setItem('GNEWS_KEY', (document.getElementById('gnews')||{}).value?.trim()||'');
          localStorage.setItem('ALPHA_KEY', (document.getElementById('alpha')||{}).value?.trim()||'');
          if(customProxyEl) localStorage.setItem('CUSTOM_PROXY', customProxyEl.value.trim());
          const sm=document.getElementById('saveMsg'); if(sm){ sm.textContent='Saved ✓'; setTimeout(()=>sm.textContent='',1200); }
        });
      }
      if(testBtn){
        testBtn.addEventListener('click', async()=>{
          if(diagEl) diagEl.textContent = 'Checking selected market…';
          testBtn.disabled=true;
          try{
            const etf=FUTURES_TO_ETF[getSelectedFutures()[0]]||'SPY';
            const data=await fetchIntraday(etf);
            const stale=showBarTime(data,etf);
            diagEl.textContent=etf+' · '+data.bars.length+' valid bars'+(stale?' · Delayed':'');
          }catch{
            unavailable();
            diagEl.textContent='No valid bars. Check your connection or proxy.';
          }finally{testBtn.disabled=false;}
        });
      }
    
      // notifications header bell handles toggle
    })();


    /* ---------------- Nav / Tabs ---------------- */
    const panelSettings=document.getElementById('panel-settings');
    const panelPnL=document.getElementById('panel-pnl');
    const navPrep=document.getElementById('nav-prep'),navTrend=document.getElementById('nav-trend'),navSettings=document.getElementById('nav-settings'),navPnL=document.getElementById('nav-pnl'),navRisk=document.getElementById('nav-risk');

    function hidePanels(){panelSettings.style.display='none';panelPnL.style.display='none'}
    function setNav(active){
      [navPrep,navTrend,navSettings,navPnL,navRisk].forEach(n=>n.classList.toggle('active',n.id===active));
      hidePanels();
      if(active==='nav-settings') panelSettings.style.display='block';
      if(active==='nav-pnl') panelPnL.style.display='block';
      if(active==='nav-prep') setTab('prep');
      if(active==='nav-trend') setTab('trend');
      if(active==='nav-risk') setTab('risk');
    }
    navPrep.onclick=()=>setNav('nav-prep'); navTrend.onclick=()=>setNav('nav-trend'); navSettings.onclick=()=>setNav('nav-settings'); navPnL.onclick=()=>setNav('nav-pnl'); navRisk.onclick=()=>setNav('nav-risk');

    const tabPrep=document.getElementById('tab-prep'), tabTrend=document.getElementById('tab-trend'), tabRisk=document.getElementById('tab-risk');
    const prepOut=document.getElementById('prepOut'), trendOut=document.getElementById('trendOut'), riskOut=document.getElementById('riskOut');
    function setTab(which){
      if(which!=='risk')++riskRun;
      if(which!=='trend')++trendRun;
      document.getElementById('riskQuickTabs').hidden=which!=='risk';
      tabPrep.classList.toggle('active',which==='prep');
      tabTrend.classList.toggle('active',which==='trend');
      tabRisk.classList.toggle('active',which==='risk');
      prepOut.style.display=(which==='prep')?'':'none';
      trendOut.style.display=(which==='trend')?'':'none';
      riskOut.style.display=(which==='risk')?'':'none';
    }

    
/* ===== Notifications bell (header quick toggle) ===== */
const bellBtn = document.getElementById('nav-bell');
const bellIcon = document.getElementById('bellIcon');
const mktReg = { start: null, end: null, etf: null };

function notifIsEnabled(){
  const v = localStorage.getItem('NOTIFY_ENABLED');
  return v === '1' || (typeof v === 'string' && v.toLowerCase() === 'true');
}
function setNotifEnabled(on){
  localStorage.setItem('NOTIFY_ENABLED', on ? 'true' : 'false');
  if(bellBtn){
    bellBtn.classList.toggle('active', !!on);
  }
  if(bellIcon){
    bellIcon.classList.remove('fa-regular','fa-solid');
    bellIcon.classList.add(on ? 'fa-solid' : 'fa-regular');
    bellIcon.classList.add('fa-bell');
  }
}
async function initBell(){
  if(!bellBtn) return;
  const on = notifIsEnabled && notifIsEnabled();
  setNotifEnabled(!!on);
  bellBtn.addEventListener('click', (e)=>{
    e.preventDefault(); e.stopPropagation();
    if(typeof openNotifSettings==='function'){ openNotifSettings(); }
  }, false);
}
function refreshMarketStatus(){
  const mktStatusEl = document.getElementById('mktStatus');
  if(!mktStatusEl) return;
  mktStatusEl.classList.remove('ok','bad','warn');
  let label = 'Session unknown';
  if(mktReg.start && mktReg.end){
    const now = Date.now();
    const open = now >= mktReg.start && now <= mktReg.end;
    mktStatusEl.classList.add(open ? 'ok' : 'bad');
    label = mktReg.etf+(open ? ' · Regular' : ' · Extended/closed');
  } else {
    mktStatusEl.classList.add('warn');
  }
  mktStatusEl.textContent = label;
}

function setMarketStatusFrom(regStart, regEnd, etf){
  mktReg.start = regStart||null;
  mktReg.end   = regEnd||null;
  if(etf) mktReg.etf = etf;
  refreshMarketStatus();
}

async function updateMarketStatusInitial(){
  try{
    const sel = getSelectedFutures();
    const etf = FUTURES_TO_ETF[sel[0]||'ES']||'SPY';
    mktReg.start=mktReg.end=null;refreshMarketStatus();
    mktReg.etf = etf;
    const all = await fetchIntraday(etf);
    if(mktReg.etf!==etf)return;
    showBarTime(all,etf);
    if(all && (all.regStart || all.regEnd)){
      setMarketStatusFrom(all.regStart, all.regEnd, etf);
    } else {
      refreshMarketStatus();
    }
  }catch(_){ unavailable(); }
}

    const futuresSel=document.getElementById('futures');
    const startBtn=document.getElementById('start'), runTrendBtn=document.getElementById('runTrend'), runRiskBtn=document.getElementById('runRisk');
    const nowEl=document.getElementById('now'), focusEl=document.getElementById('focus'), summaryEl=document.getElementById('summary'), linksEl=document.getElementById('links');
    const keyStatusEl=document.getElementById('keyStatus'), gnewsEl=document.getElementById('gnews'), alphaEl=document.getElementById('alpha');
    const saveBtn=document.getElementById('saveKeys'), saveMsg=document.getElementById('saveMsg');

    const trendWinEl=document.getElementById('trendWin'), trendSymEl=document.getElementById('trendSym'), trendTimeEl=document.getElementById('trendTime'), trendSummaryEl=document.getElementById('trendSummary'), trendAdviceEl=document.getElementById('trendAdvice'), trendCanvas=document.getElementById('trendChart');
    const riskWinEl=document.getElementById('riskWin'), riskSymEl=document.getElementById('riskSym'), riskTimeEl=document.getElementById('riskTime'), riskSummaryEl=document.getElementById('riskSummary'), riskAdviceEl=document.getElementById('riskAdvice'), riskCanvas=document.getElementById('riskChart');
    const trendLegend=document.getElementById('trendLegend');
    const riskLegend=document.getElementById('riskLegend');

    /* ---------------- Timeframe ---------------- */
    let trendMinutes=15;
    const segBtns=document.querySelectorAll('.segbtn[data-tf]');
    function setTfActive(mins){
      segBtns.forEach(btn=>btn.classList.toggle('active',parseInt(btn.dataset.tf,10)===mins));
      trendMinutes=mins; localStorage.setItem('tp.window',String(mins)); trendWinEl.textContent=mins+'m'; riskWinEl.textContent=mins+'m';
    }
    segBtns.forEach(btn=>btn.addEventListener('click',()=>setTfActive(parseInt(btn.dataset.tf,10))));

    /* ---------------- Keys ---------------- */
    function loadKeys(){gnewsEl.value=localStorage.getItem('GNEWS_KEY')||'';alphaEl.value=localStorage.getItem('ALPHA_KEY')||''}
    if(saveBtn)loadKeys();

    /* ---------------- Futures helpers ---------------- */
    function getSelectedFutures(){return Array.from(futuresSel.selectedOptions).map(o=>o.value)}
    document.querySelectorAll('.bundle[data-bundle]').forEach(b=>b.addEventListener('click',()=>{const arr=b.dataset.bundle.split(',');for(const o of futuresSel.options)o.selected=arr.includes(o.value);futuresSel.dispatchEvent(new Event('change',{bubbles:true}))}));

    function showPrepHeader(markets){nowEl.textContent=new Date().toLocaleString();focusEl.textContent=markets.join(', ')}
    function makeLinks(markets){const q=encodeURIComponent(markets.join(' ')||'ES NQ');linksEl.innerHTML=`<li><a target="_blank" href="https://www.google.com/search?q=index+futures">Index Futures Snapshot</a></li><li><a target="_blank" href="https://www.google.com/search?q=today+economic+calendar">Economic Calendar</a></li><li><a target="_blank" href="https://news.google.com/">Macro headlines</a></li><li><a target="_blank" href="https://news.google.com/search?q=${q}">News for ${markets.join(', ')}</a></li>`}

    /* ---------------- Maps ---------------- */
    const FUTURES_TO_ETF={ES:'SPY',NQ:'QQQ',YM:'DIA',RTY:'IWM',CL:'USO',GC:'GLD',ZN:'IEF','6E':'FXE'};
    const ETF_TO_STOOQ={SPY:'spy.us',QQQ:'qqq.us',DIA:'dia.us',IWM:'iwm.us',USO:'uso.us',GLD:'gld.us',IEF:'ief.us',FXE:'fxe.us'};

    /* ---------------- Sentiment rules ---------------- */
    const POS=['beat','surge','strong','record','optim','rally','up','gain','bull','expand','growth'];
    const NEG=['miss','fall','weak','cut','warn','down','bear','slump','contract','decline','risk','halt','ban','tariff'];
    function headlineScore(t){const s=t.toLowerCase();let n=0;POS.forEach(w=>{if(s.includes(w))n++});NEG.forEach(w=>{if(s.includes(w))n--});return n}
    function overallLabel(score){if(score>=2)return['Bullish','ok'];if(score<=-2)return['Bearish','bad'];return['Neutral','warn']}

    const CAUSE_RULES=[
      {key:'fed',label:'Fed/Rate outlook',pat:/(fed|powell|fomc|rate cut|rate hike|yield|treasury|dot plot|t-bill|t-note|t-bond)/i,w:2},
      {key:'cpi',label:'Inflation (CPI/PCE)',pat:/(cpi|pce|inflation|core inflation|ppi)/i,w:2},
      {key:'jobs',label:'Labor data',pat:/(nonfarm|nfp|payrolls|unemployment|jobless|initial claims|jolts)/i,w:2},
      {key:'gdp',label:'Growth data',pat:/(gdp|growth|pmis?)/i,w:1},
      {key:'earnings',label:'Earnings',pat:/(earnings|eps|revenue|guidance|beats?|miss(es)?|outlook|forecast)/i,w:2},
      {key:'mega',label:'Mega-cap tech',pat:/(apple|aapl|microsoft|msft|amazon|amzn|google|alphabet|googl|meta|fb|nvidia|nvda|tsla)/i,w:2},
      {key:'china',label:'China',pat:/(china|beijing|shanghai|pboc|property crisis|evergrande)/i,w:1},
      {key:'geopol',label:'Geopolitics',pat:/(war|missile|strike|conflict|israel|ukraine|taiwan|sanction|tariff|houthis?)/i,w:2},
      {key:'oil',label:'Oil/Energy',pat:/(oil|brent|wti|opec|opec\+|gasoline|refinery|energy prices?)/i,w:1},
      {key:'banks',label:'Banks/Credit',pat:/(bank(s)?|credit|default|downgrade|upgrade|capital|liquidity|stress test)/i,w:1},
      {key:'crypto',label:'Crypto',pat:/(bitcoin|btc|ethereum|eth|crypto|spot etf)/i,w:1},
      {key:'reg',label:'Regulation/Policy',pat:/(regulat(e|ion)|antitrust|probe|ftc|doj|ec|ban|export controls?)/i,w:1}
    ];
    const WHY_PCT=0.35;

    function topCausesFromHeadlines(headlines,max=3){
      const scores=new Map();const examples={};
      for(const h of (headlines||[])){for(const r of CAUSE_RULES){if(r.pat.test(h)){scores.set(r.key,(scores.get(r.key)||0)+r.w);if(!examples[r.key])examples[r.key]=h}}}
      return Array.from(scores.entries()).sort((a,b)=>b[1]-a[1]).slice(0,max).map(([key,score])=>({key,score,label:CAUSE_RULES.find(rr=>rr.key===key).label,sample:examples[key]}))
    }
    function moveDescriptor(pct){const ap=Math.abs(pct);if(ap>=2)return'surging';if(ap>=1)return'up solidly';if(ap>=0.5)return'firm';if(ap>=0.2)return'slightly higher';return'little changed'}
    function escapeText(text){const el=document.createElement('span');el.textContent=String(text);return el.innerHTML}
    function buildWhyNarrative({dayRes,headlines}){const parts=[];if(dayRes?.ok){const dir=dayRes.pct>=0?'higher':'lower',tone=moveDescriptor(dayRes.pct);parts.push(`Daily change (${dayRes.pct.toFixed(2)}% ${dir} for ${dayRes.etf} at the last close).`)}const causes=topCausesFromHeadlines(headlines,3);if(causes.length){parts.push(`Related topics: ${causes.map(c=>c.label).join(', ')}.`);const s=causes[0].sample;if(s)parts.push(`e.g., “${s.replace(/"/g,'')}”.`)}else parts.push(`No dominant driver detected; tone appears mixed.`);return parts.join(' ')}

    /* ---------------- Fetch helpers ---------------- */
    async function fetchJsonOnce(u,t=9000){const c=new AbortController();const to=setTimeout(()=>c.abort('timeout'),t);try{const r=await fetch(u,{signal:c.signal,cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);return await r.json()}finally{clearTimeout(to)}}
    async function fetchJsonRetry(u,tries=2){let e=null;for(let i=0;i<tries;i++){try{return await fetchJsonOnce(u,i?12000:9000)}catch(x){e=x;await new Promise(r=>setTimeout(r,300))}}throw e}
    async function fetchTextOnce(u,t=9000){const c=new AbortController();const to=setTimeout(()=>c.abort('timeout'),t);try{const r=await fetch(u,{signal:c.signal,cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);return await r.text()}finally{clearTimeout(to)}}
    async function fetchTextRetry(u,tries=2){let e=null;for(let i=0;i<tries;i++){try{return await fetchTextOnce(u,i?12000:9000)}catch(x){e=x;await new Promise(r=>setTimeout(r,300))}}throw e}

    /* ---------------- Headlines ---------------- */
    async function getHeadlines(markets){
      const gkey=(localStorage.getItem('GNEWS_KEY')||'').trim();
      if(gkey){try{const q=encodeURIComponent(markets.join(' OR '));const url=`https://gnews.io/api/v4/search?q=${q}&lang=en&country=us&max=20&token=${gkey}`;const data=await fetchJsonRetry(url,2);const headlines=(data.articles||[]).map(a=>a.title||'').filter(Boolean);return {ok:true,source:'gnews',headlines}}catch(e){}}
      const q=encodeURIComponent(markets.join(' '));const rss=`https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en&t=${Date.now()}`;
      try{const xml=await fetchTextRetry(PROXY_RAW+encodeURIComponent(rss),2);const doc=new DOMParser().parseFromString(xml,'text/xml');const items=Array.from(doc.querySelectorAll('item>title'));const heads=items.map(n=>n.textContent||'').filter(Boolean);return {ok:heads.length>0,source:'rss-proxy',headlines:heads}}catch(e){return {ok:false,source:'rss-proxy',reason:String(e)}}}

    /* ---------------- Last day (Alpha→Yahoo→Stooq) ---------------- */
    async function getLastDayMove(markets){
      const akey=(localStorage.getItem('ALPHA_KEY')||'').trim();
      const etf=FUTURES_TO_ETF[markets[0]||'ES']||'SPY';
      if(akey){try{const url=`https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${etf}&apikey=${akey}`;const data=await fetchJsonRetry(url,2);const s=data['Time Series (Daily)']||{};const d=Object.keys(s).sort().reverse();if(d.length>=2){const c0=parseFloat(s[d[0]]['4. close']), c1=parseFloat(s[d[1]]['4. close']);const pct=((c0-c1)/c1)*100, delta=c0-c1;const closes=d.slice(0,10).reverse().map(k=>parseFloat(s[k]['4. close'])).filter(n=>isFinite(n));return {ok:true,etf,latest:d[0],prior:d[1],pct,delta,closes,source:'alpha'}}}catch(e){}}
      try {
        const url='https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(etf)+'?range=1mo&interval=1d';
        const data=await fetchJsonRetry(PROXY_RAW+encodeURIComponent(url),2);
        const chart=data?.chart?.result?.[0];
        const points=dailyPoints(chart);
        if(points.length>=2){
          const last=points.at(-1),previous=points.at(-2);
          const delta=last.close-previous.close;
          return {ok:true,etf,latest:last.date,prior:previous.date,pct:100*delta/previous.close,
            delta,closes:points.slice(-10).map(p=>p.close),source:'Yahoo'};
        }
      } catch {}
      const sym=ETF_TO_STOOQ[etf]||'spy.us';const srcs=[`https://stooq.com/q/d/l/?s=${encodeURIComponent(sym)}&i=d&t=${Date.now()}`,`https://stooq.pl/q/d/l/?s=${encodeURIComponent(sym)}&i=d&t=${Date.now()}`];
      let lastErr=null;for(const u of srcs){try{const csv=await fetchTextRetry(PROXY_RAW+encodeURIComponent(u),2);const rows=csv.trim().split('\n');if(rows.length>=3){const last=rows.at(-1).split(','), prev=rows.at(-2).split(',');const c0=parseFloat(last[4]), c1=parseFloat(prev[4]);if(!isFinite(c0)||!isFinite(c1)) throw new Error('bad close');const pct=((c0-c1)/c1)*100, delta=c0-c1;const closes=rows.slice(-11).slice(1).map(r=>parseFloat(r.split(',')[4])).filter(v=>isFinite(v));return {ok:true,etf,latest:last[0],prior:prev[0],pct,delta,closes,source:u.includes('.pl')?'stooq-proxy(pl)':'stooq-proxy(com)'}}}catch(e){lastErr=e}}return {ok:false,reason:String(lastErr||'fetch failed')}}
    function sentimentFrom(h){const total=h.reduce((a,t)=>a+headlineScore(t),0);const [label,cls]=overallLabel(total);return {label,cls,total}}
    function drawSparkline(container,values){if(!values||values.length<2)return;const c=document.createElement('canvas');c.className='chart';container.appendChild(c);drawLineChart(c,values.map((v,i)=>({c:v,t:i})))}

    /* ---------------- Charts ---------------- */

    function quantile(arr, q){
      if(!arr || !arr.length) return NaN;
      const a=[...arr].sort((x,y)=>x-y); 
      const pos=(a.length-1)*q;
      const base=Math.floor(pos), rest=pos-base;
      if(a[base+1]!==undefined) return a[base]+rest*(a[base+1]-a[base]);
      return a[base];
    }

    function sizeCanvas(canvas){
      const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const cssW = canvas.clientWidth || 700;
      const cssH = canvas.clientHeight || 190;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      return { ctx: canvas.getContext('2d'), w: canvas.width, h: canvas.height, dpr };
    }


      function drawCandleChart(canvas, bars, opts = {}) {
  const progressLast = Math.max(0, Math.min(1, Number(opts.progressFracLast || 1)));
  const robustZoom = opts.robustZoom !== false;

  // MUST get ctx,w,h before we can draw anything
  const { ctx, w, h } = sizeCanvas(canvas);        // ← required first
  ctx.clearRect(0, 0, w, h);

  if (!bars || bars.length < 2) {
    // Show "No data" overlay instead of leaving it blank
    ctx.fillStyle = '#aaa';
    ctx.font = '12px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No data', w / 2, h / 2);
    return;
  }
      const pad = 12;
      const highs = bars.map(b=>b.h), lows = bars.map(b=>b.l);
      let min = Math.min(...lows), max = Math.max(...highs);
      if(robustZoom && bars.length>=5){
        const ql = quantile(lows, 0.05), qh = quantile(highs, 0.95);
        min = Math.min(min, ql); max = Math.max(max, qh);
        // ensure a minimum relative range to keep candles visible
        const mid = (min+max)/2; const rel = (max-min)/Math.max(1e-9, mid);
        const minRel = 0.0015; // 0.15%
        if(rel < minRel){
          const pad = mid*minRel/2;
          min = mid - pad; max = mid + pad;
        }
        // small padding
        const pad2 = (max-min)*0.001;
        min -= pad2; max += pad2;
      }
      const range = (max-min)||1;
      const step = (w - pad*2) / (bars.length-1);
      const bodyFrac = 0.55; // candle body width fraction (mobile-friendly)
      const bodyW = Math.max(2, step * bodyFrac);

      // subtle grid
      ctx.strokeStyle = '#2d2d33';
      ctx.lineWidth = 1;
      for (let i=1;i<=3;i++){
        const y = pad + (h - pad*2) * (i/4);
        ctx.beginPath(); ctx.moveTo(pad,y); ctx.lineTo(w-pad,y); ctx.stroke();
      }

      // wicks + bodies
      for (let i=0;i<bars.length;i++){
        const b = bars[i];
        const x = pad + step*i;
        const yH = h - pad - ((b.h - min)/range)*(h - pad*2);
        const yL = h - pad - ((b.l - min)/range)*(h - pad*2);
        const yO = h - pad - ((b.o - min)/range)*(h - pad*2);
        const yC = h - pad - ((b.c - min)/range)*(h - pad*2);
        const up = b.c >= b.o;

        // wick (always full so you still see range)
        ctx.strokeStyle = up ? '#6abd74' : '#e05d5d';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, yH); ctx.lineTo(x, yL); ctx.stroke();

        // body (last bar can render partially by time progress)
        const top = Math.min(yO, yC), bot = Math.max(yO, yC);
        ctx.fillStyle = up ? '#6abd74' : '#e05d5d';
        const widthScale = (i === bars.length-1) ? (progressLast || 1) : 1;
        const wBody = Math.max(2, bodyW * widthScale);
        ctx.fillRect(x - bodyW/2, top, wBody, Math.max(2, bot-top));
      }

      // overlays: VWAP across closes (proxy). Draw after candles.
      if (opts.vwap){
        let cumPV=0, cumV=0;
        ctx.beginPath();
        ctx.strokeStyle = '#7424ac';
        ctx.setLineDash([5,4]);
        ctx.lineWidth = 2;
        for (let i=0;i<bars.length;i++){
          const b = bars[i];
          const x = pad + step*i;
          cumPV += (b.c||b.o) * (b.v||1);
          cumV  += (b.v||1);
          const vwap = cumPV / Math.max(1,cumV);
          const y = h - pad - ((vwap - min)/range)*(h - pad*2);
          if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // optional close line for clarity
      if (opts.closeLine){
        ctx.beginPath();
        ctx.strokeStyle = '#6424ac';
        ctx.lineWidth = 1.75;
        for (let i=0;i<bars.length;i++){
          const b = bars[i];
          const x = pad + step*i;
          const y = h - pad - ((b.c - min)/range)*(h - pad*2);
          if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
        }
        ctx.stroke();
      }
    }

    // Simple tiny line chart for sparkline in Prep (unchanged)
    function drawLineChart(canvas,points){
      const {ctx,w,h}=sizeCanvas(canvas);
      if(!points || points.length<2) return;
      const pad=10; const min=Math.min(...points.map(p=>p.c)), max=Math.max(...points.map(p=>p.c)); const range=(max-min)||1;
      const step=(w-pad*2)/(points.length-1);
      ctx.beginPath();
      ctx.lineWidth=2; ctx.strokeStyle = '#6424ac';
      points.forEach((p,i)=>{const x=pad+step*i; const y=h-pad-((p.c-min)/range)*(h-pad*2); if(i===0)ctx.moveTo(x,y); else ctx.lineTo(x,y)});
      ctx.stroke();
    }

    /* ---------------- Prep summary ---------------- */
    let prepRun=0;
    async function buildSummary(markets){
      const run=++prepRun;
      nowEl.textContent=new Date().toLocaleString();
      const gkey=(localStorage.getItem('GNEWS_KEY')||'').trim(), akey=(localStorage.getItem('ALPHA_KEY')||'').trim();
      keyStatusEl.textContent=(!gkey||!akey)?'Using proxy for any missing services.':'Using saved API keys where available.';
      summaryEl.innerHTML='<span class="spinner"></span> Analyzing...';
      const [newsRes,dayRes]=await Promise.all([getHeadlines(markets),getLastDayMove(markets)].map(task=>task.catch(()=>({ok:false}))));
      if(run!==prepRun)return;
      const parts=[];
      if(newsRes.ok&&newsRes.headlines?.length){
        const senti=sentimentFrom(newsRes.headlines);
        const overall=senti.total>=2?'lean <b>bullish</b>':(senti.total<=-2?'lean <b>bearish</b>':'look <b>mixed/neutral</b>');
        parts.push(`<div class="pill ${senti.cls}"><i class="fa-regular fa-newspaper"></i> News sentiment (${newsRes.source}): <strong>${senti.label}</strong></div>`);
        parts.push(`<p style="margin-top:8px">Headline keywords for <b>${markets.join(', ')}</b> ${overall} in this sample.</p>`);
        const top=newsRes.headlines.slice(0,5).map(h=>`<li>${escapeText(h)}</li>`).join('');
        parts.push(`<details style="margin-top:6px"><summary>Top headlines</summary><ul>${top}</ul></details>`);
      } else {
        parts.push(`<div class="muted"><i class="fa-regular fa-newspaper"></i> News sentiment unavailable${newsRes.reason?' ('+escapeText(newsRes.reason)+')':''}</div>`);
      }
      if(dayRes.ok){
        const dir=dayRes.pct>=0?'▲':'▼',cls=dayRes.pct>=0?'ok':'bad';
        let weekendHint=''; try{const dL=new Date(dayRes.latest).getDay(),dP=new Date(dayRes.prior).getDay(); if(dL===1&&dP===5) weekendHint=' (Fri → Mon)';}catch(_){ }
        parts.push(`<div class="pill ${cls}" style="margin-top:8px"><i class="fa-solid fa-chart-line"></i> Daily change (${dayRes.etf}, ${dayRes.source}): ${dir} ${dayRes.pct.toFixed(2)}% (close ${escapeText(dayRes.latest)}${weekendHint})</div>`);
      } else {
        parts.push(`<div class="muted" style="margin-top:8px">Last day summary unavailable${dayRes.reason?' ('+escapeText(dayRes.reason)+')':''}</div>`);
      }
      try{
        const showWhy=dayRes?.ok&&Math.abs(dayRes.pct)>=WHY_PCT;
        if(showWhy){
          const why=buildWhyNarrative({dayRes,headlines:(newsRes.ok?newsRes.headlines:[])});
          parts.push(`<p style="margin-top:10px"><strong>Why?</strong> ${escapeText(why)}</p>`);
        }
      }catch(_){ }
      summaryEl.innerHTML=parts.join('');
      if(dayRes.ok&&dayRes.closes?.length) drawSparkline(summaryEl,dayRes.closes);
    }

    
/* ===== Notifications & Busy streak tracking ===== */
function notifyEnabled(){
  const v = localStorage.getItem('NOTIFY_ENABLED');
  const on = v === '1' || (typeof v === 'string' && v.toLowerCase() === 'true');
  return on && ('Notification' in window);
}
async function notifyNow(title, body){
  if(!notifyEnabled()) return;
  let perm = Notification.permission;

  if(perm!=='granted') return;
  try{ new Notification(title, { body }); }catch(_){}
}

// track sustained busy (>= 5 minutes) based on our aligned 30s refresh
let _busyStreakMs = 0;
let _busyLastTick = Date.now();
let _busyNotified = false;
function busyTrackerTick(isBusy){
  const now = Date.now();
  const gap = now - _busyLastTick;
  if(gap>65000){ _busyStreakMs=0;_busyNotified=false; }
  const dt = gap>65000 ? 0 : Math.max(0,gap);
  _busyLastTick = now;
  if(isBusy){
    _busyStreakMs += dt;
    if(!_busyNotified && _busyStreakMs >= 5*60*1000){
      _busyNotified = true;
      if(localStorage.getItem('NOTIFY_BUSY5')!=='false')notifyNow('Market is busy!', `Tape has been busy for ${(Math.round(_busyStreakMs/6000)/10).toFixed(1)} min.`);
    }
  }else{
    _busyStreakMs = 0;
    _busyNotified = false;
  }
}

/* ===== Notifications settings UI + rules (enhanced) ===== */
(function(){
  const LS = {
    ENABLED:'NOTIFY_ENABLED',
    BUSY5:'NOTIFY_BUSY5',            // bool
    CONF_DROP:'NOTIFY_CONF_DROP',    // percent integer threshold e.g. 7
    WEARY:'NOTIFY_WEARY',            // bool
    FLIP:'NOTIFY_FLIP',              // bool
    SELECTED_ONLY:'NOTIFY_SEL_ONLY'  // bool
  };
  const DEFAULTS = { enabled:false, busy5:true, confDrop:7, weary:true, flip:true, selectedOnly:true };
  const read = (k, d)=>{
    try{ const v=localStorage.getItem(k); return v===null? d : (/^\d+$/.test(v)? Number(v): (v==='true'? true: (v==='false'? false: v))); }catch(_){ return d; }
  };
  const write = (k,v)=>{ try{ localStorage.setItem(k, String(v)); }catch(_){} };

  function getPrefs(){
    return {
      enabled: read(LS.ENABLED, DEFAULTS.enabled) ? true:false,
      busy5:   read(LS.BUSY5, DEFAULTS.busy5) ? true:false,
      confDrop: Number(read(LS.CONF_DROP, DEFAULTS.confDrop))||DEFAULTS.confDrop,
      weary:   read(LS.WEARY, DEFAULTS.weary) ? true:false,
      flip:    read(LS.FLIP, DEFAULTS.flip) ? true:false,
      selectedOnly: read(LS.SELECTED_ONLY, DEFAULTS.selectedOnly) ? true:false
    };
  }
  function savePrefs(p){
    write(LS.ENABLED, p.enabled? 'true':'false');
    write(LS.BUSY5, p.busy5? 'true':'false');
    write(LS.CONF_DROP, String(Math.max(1, Math.min(30, Math.round(p.confDrop||DEFAULTS.confDrop)))));
    write(LS.WEARY, p.weary? 'true':'false');
    write(LS.FLIP, p.flip? 'true':'false');
    write(LS.SELECTED_ONLY, p.selectedOnly? 'true':'false');
    // also reflect header bell state
    try{
      const bell=document.getElementById('nav-bell'), icon=document.getElementById('bellIcon');
      bell && bell.classList.toggle('active', !!p.enabled);
      if(icon){ icon.classList.remove('fa-regular','fa-solid'); icon.classList.add(p.enabled?'fa-solid':'fa-regular','fa-bell'); }
    }catch(_){}
  }
  // reuse earlier helpers
  window.notifIsEnabled = ()=> getPrefs().enabled;

  // Build and show settings using the existing explain modal
  window.openNotifSettings = async function(){
    const prefs = getPrefs();
    const html = `
      <form id="notifForm" class="formgrid" style="min-width:280px;max-width:520px">
        <label class="row"><span>Enable notifications</span>
          <input type="checkbox" id="nf_on" ${prefs.enabled?'checked':''} />
        </label>
        <hr/>
        <label class="row"><span>Alert if tape is <b>Busy ≥ 5 min</b></span>
          <input type="checkbox" id="nf_busy" ${prefs.busy5?'checked':''} />
        </label>
        <label class="row"><span>Alert on <b>score drop</b> ≥ <b id="nf_dropLbl">${prefs.confDrop}%</b></span>
          <input type="range" min="3" max="20" step="1" id="nf_drop" value="${prefs.confDrop}" />
        </label>
        <label class="row"><span>Alert when score in <b>50–60%</b> “weary” zone</span>
          <input type="checkbox" id="nf_weary" ${prefs.weary?'checked':''} />
        </label>
        <label class="row"><span>Alert on <b>signal flip</b> (e.g., Bullish → Neutral/Bearish)</span>
          <input type="checkbox" id="nf_flip" ${prefs.flip?'checked':''} />
        </label>
        <label class="row"><span>Only for <b>current/selected symbols</b></span>
          <input type="checkbox" id="nf_sel" ${prefs.selectedOnly?'checked':''} />
        </label>
        <p class="muted" style="font-size:12px;margin-top:10px">
          Notifications use your browser. You may need to allow them when prompted.
          Applies only while this tab is open.
        </p>
      </form>`;
    if(typeof openExplain==='function'){
      openExplain({title:'Notifications', html});
      // Bind interactions after the modal is inserted
      requestAnimationFrame(()=>{
        const $ = sel => document.querySelector('#explainModal '+sel);
        const on = $('#nf_on'), busy=$('#nf_busy'), dr=$('#nf_drop'), drLbl=$('#nf_dropLbl'), wy=$('#nf_weary'), fl=$('#nf_flip'), sel=$('#nf_sel');
        if(dr && drLbl){ dr.addEventListener('input', ()=> drLbl.textContent = dr.value+'%'); }
        const save = async()=>{
          const newPrefs = {
            enabled: !!(on && on.checked),
            busy5: !!(busy && busy.checked),
            confDrop: dr ? Number(dr.value||prefs.confDrop) : prefs.confDrop,
            weary: !!(wy && wy.checked),
            flip: !!(fl && fl.checked),
            selectedOnly: !!(sel && sel.checked)
          };
          // if enabling, request permission
          if(newPrefs.enabled && 'Notification' in window){
            try{
              if(Notification.permission==='default'){
                const perm = await Notification.requestPermission().catch(()=>{});
                if(perm!=='granted'){ newPrefs.enabled=false; }
              } else if(Notification.permission==='denied'){
                newPrefs.enabled=false;
              }
            }catch(_){}
          }
          if(!('Notification' in window) || Notification.permission!=='granted')newPrefs.enabled=false;
          if(on)on.checked=newPrefs.enabled;
          savePrefs(newPrefs);
        };
        // Save on any change
        [on,busy,dr,wy,fl,sel].forEach(el=>{ if(el) el.addEventListener('change', save, false); });
      });
    }
  };

  /* ------- Rules evaluation ------- */
  const lastState = Object.create(null); // by symbol: {conf,lastLabel,lastNotifyTs}
  window.notifCheckPred = function(sym, pred, info){
    const prefs = getPrefs();
    if(!prefs.enabled) return;
    if(prefs.selectedOnly){
      try{
        const sel = (typeof getSelectedFutures==='function') ? getSelectedFutures() : null;
        if(Array.isArray(sel) && sel.length && !sel.includes(sym) && sym!==((sel[0]||'').toUpperCase())) return;
      }catch(_){}
    }
    const st = lastState[sym] || {};
    const confNow = Math.round((pred.conf||0)*100);
    const labelNow = String(pred.label||'').toLowerCase();

    // 1) Confidence drop alert
    if(typeof st.conf==='number'){
      const drop = st.conf - confNow;
      if(drop >= (prefs.confDrop||7)){
        notifyNow('Confidence dropped', `From ${st.conf}% to ${confNow}% on ${sym}.`);
      }
    }

    // 2) Weary zone alert (50–60%)
    if(prefs.weary && confNow>=50 && confNow<=60){
      notifyNow('Weary confidence zone', `${sym} confidence at ${confNow}%. Consider pausing.`);
    }

    // 3) Signal flip alert
    if(prefs.flip && st.label && st.label!=='bullish' && labelNow==='bullish'){
      // entering bullish
      notifyNow('Signal: Bullish', `${sym} turned Bullish (${confNow}%).`);
    } else if(prefs.flip && st.label && st.label==='bullish' && labelNow!=='bullish'){
      notifyNow('Signal changed', `${sym} flipped to ${pred.label} (${confNow}%).`);
    }

    // Save
    lastState[sym] = {conf:confNow, label:labelNow, t:Date.now()};
    // Busy tracking is handled separately by busyTrackerTick
  };

  // Replace bell click to open settings
  try{
    const bellBtn = document.getElementById('nav-bell');
    if(bellBtn){
      bellBtn.addEventListener('click', (e)=>{ e.preventDefault(); e.stopPropagation(); openNotifSettings(); }, {capture:true});
    }
  }catch(_){}
})();/* ---------------- Intraday fetch ---------------- */
    const inflight=new Map();
    function fetchIntraday(etf){
      if(!navigator.onLine)return Promise.reject(Error("Offline"));
      if(!inflight.has(etf)) inflight.set(etf,readIntraday(etf).finally(()=>inflight.delete(etf)));
      return inflight.get(etf);
    }
    function showBarTime(all,etf,node){
      const t=all.bars.at(-1).t;
      const age=Math.max(0,Math.floor((Date.now()-t)/60000));
      const stale=barDelayed(t,Date.now());
      const when=new Date(t).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' CT';
      if(node) node.textContent='Last bar · '+when;
      const chip=document.getElementById('conn2');
      chip.textContent=etf+' · '+(stale?'Delayed':age+'m ago');
      chip.title=when;
      chip.className='chip '+(stale?'warn':'ok');
      return stale;
    }
    function unavailable(){
      const chip=document.getElementById('conn2');
      chip.textContent=navigator.onLine?'Data unavailable':'Offline';
      chip.className='chip warn';chip.title='';
    }
    async function readIntraday(etf){
      const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(etf)}?range=1d&interval=1m&includePrePost=true&t=${Date.now()}`;
      const _r = (typeof fetchWithFallback==='function') ? await fetchWithFallback(u,'json',12000,{}) : null;
      if(!_r?.ok)throw Error('Chart unavailable');
      const data=_r.data;
      const r = data?.chart?.result?.[0];
      const q = r?.indicators?.quote?.[0];
      const ts = r?.timestamp || [];
      const out = [];
      for (let i = 0; i < ts.length; i++) {
        const o=q?.open?.[i], h=q?.high?.[i], l=q?.low?.[i], _c = q?.close?.[i], v = q?.volume?.[i] ?? 0;
        const c = _c;
        if ([ts[i],o,h,l,c].every(n=>Number.isFinite(n)&&n>0) && Number.isFinite(v) && v>=0 && l<=Math.min(o,c) && h>=Math.max(o,c) && ts[i]*1000<=Date.now()+60000) out.push({ t: ts[i] * 1000, o, h, l, c, v });
      }

      // Pull regular trading period from Yahoo meta (NYSE session for ETFs)
      const reg = r?.meta?.currentTradingPeriod?.regular;
      const regStart = (reg?.start ? reg.start * 1000 : null);
      const regEnd   = (reg?.end   ? reg.end   * 1000 : null);

      if(!out.length) throw Error('No valid candles');
      out.sort((a,b)=>a.t-b.t);
      return { bars: out, regStart, regEnd };
    }
    function filterToSession(bars, regStart, regEnd){
      if (regStart) {
        // Include post‑market data; just enforce lower bound from regular session start.
        // If there are no bars yet in the regular session (e.g. before market opens),
        // fall back to the full intraday history so pre‑market bars can be used.
        const sessionBars = bars.filter(b => b.t >= regStart);
        return sessionBars.length > 0 ? sessionBars : bars;
      }
      const MAX_MIN = 390; // fallback: last day of 1‑min bars
      return bars.slice(-MAX_MIN);
    }

    function lastBarProgress(bars){
      if(!bars || !bars.length) return 1;
      const last = bars.at(-1);
      const ageMs = Date.now() - (last.t||Date.now());
      const frac = ageMs/60000; // minute progress
      if(!isFinite(frac)) return 1;
      return Math.max(0.05, Math.min(1, frac)); // min visual width
    }
    function statsTrend(windowBars){
      if(windowBars.length<5) return {ok:false,reason:'not enough bars'};
      const closes=windowBars.map(b=>b.c), vols=windowBars.map(b=>b.v);
      const first=closes[0], last=closes.at(-1);
      const pct=(last-first)/first*100, delta=last-first;
      const rets=[]; for(let i=1;i<closes.length;i++){ const r=(closes[i]-closes[i-1])/closes[i-1]; if(isFinite(r)) rets.push(r); }
      const mean=rets.reduce((a,b)=>a+b,0)/Math.max(1,rets.length);
      const varr=rets.reduce((a,b)=>a+(b-mean)*(b-mean),0)/Math.max(1,rets.length);
      const std=Math.sqrt(varr);
      const median=arr=>{const a=[...arr].sort((x,y)=>x-y); const m=Math.floor(a.length/2); return a.length%2?a[m]:(a[m-1]+a[m])/2;};
      const volMed=median(vols), volAvg=vols.reduce((a,b)=>a+b,0)/vols.length, volRatio=volMed>0?volAvg/volMed:1;
      let sx=0,sy=0,sxx=0,sxy=0; for(let i=0;i<closes.length;i++){ sx+=i; sy+=closes[i]; sxx+=i*i; sxy+=i*closes[i]; }
      const n=closes.length, denom=(n*sxx - sx*sx)||1; const slope=(n*sxy - sx*sy)/denom; const slopePctPerHour=(slope/first)*60*100;
      let direction='Sideways',dirClass='warn'; if(pct>=0.2||slopePctPerHour>=0.5){direction='Uptrend';dirClass='ok'} else if(pct<=-0.2||slopePctPerHour<=-0.5){direction='Downtrend';dirClass='bad'}
      const busy=(std>=0.0006)||(volRatio>=1.20); const busyLabel=busy?'Busy':'Calmer',busyClass=busy?'ok':'warn';
      return {ok:true,pct,delta,std,volRatio,slopePctPerHour,direction,dirClass,busyLabel,busyClass,closes,bars:windowBars}
    }

    function drawTrend(canvas,bars,progressFrac){ drawCandleChart(canvas,bars,{vwap:true,closeLine:true,progressFracLast:progressFrac,robustZoom:true}); }

    function tradeSuggestion(info){
      if(!info?.ok) return {text:'—',action:'Wait'};
      if(info.direction==='Uptrend'&&info.busyLabel==='Busy') return {text:'Recommend: <b>Buy</b> (uptrend + active tape)',action:'Buy'};
      if(info.direction==='Downtrend'&&info.busyLabel==='Busy') return {text:'Recommend: <b>Sell</b> (downtrend + active tape)',action:'Sell'};
      if(info.direction==='Uptrend') return {text:'Recommend: <b>Buy (cautious)</b> (uptrend, calmer tape)',action:'Buy'};
      if(info.direction==='Downtrend') return {text:'Recommend: <b>Sell (cautious)</b> (downtrend, calmer tape)',action:'Sell'};
      return {text:'Recommend: <b>Wait</b> (sideways / mixed)',action:'Wait'};
    }

    function computeVWAP(bars){
      let cumPV=0,cumV=0; const out=[];
      for(const b of bars){ cumPV+= (b.c||b.o)*(b.v||1); cumV+= (b.v||1); out.push(cumPV/Math.max(1,cumV)); }
      return out;
    }
// === Smarter lean window: move vs noise, VWAP, consistency, slope ===
function leanWindowSmart(bars, minutesDesired){
  const lastN = (bars||[]).slice(-minutesDesired);
  if(lastN.length < 3) return null;

  const closes = lastN.map(b=>b.c);
  const first = closes[0], last = closes.at(-1);
  const pct = ((last-first)/Math.max(1e-9, first))*100;

  // up/down bar consistency
  let ups=0, downs=0;
  for(let i=1;i<closes.length;i++){
    const d = closes[i] - closes[i-1];
    if(d>0) ups++; else if(d<0) downs++;
  }

  // slope %/hr (linear regression on closes)
  let sx=0,sy=0,sxx=0,sxy=0; const n=closes.length;
  for(let i=0;i<n;i++){ sx+=i; sy+=closes[i]; sxx+=i*i; sxy+=i*closes[i]; }
  const denom=(n*sxx - sx*sx) || 1;
  const slope=(n*sxy - sx*sy)/denom;
  const slopePctPerHour=(slope/Math.max(1e-9, first))*60*100;

  // volatility (1m returns)
  const rets=[];
  for(let i=1;i<closes.length;i++){
    const r=(closes[i]-closes[i-1])/Math.max(1e-9, closes[i-1]);
    if(isFinite(r)) rets.push(r);
  }
  const mean=rets.reduce((a,b)=>a+b,0)/Math.max(1,rets.length);
  const varr=rets.reduce((a,b)=>a+(b-mean)*(b-mean),0)/Math.max(1,rets.length);
  const std=Math.sqrt(varr)||0;

  // VWAP alignment over the window
  const vwapArr = computeVWAP(lastN);
  const vwap = vwapArr.at(-1);
  const aboveVWAP = last > vwap;

  // z-score of the net move vs noise (normalized by sqrt(N))
  const z = std>0 ? Math.abs((last-first)/Math.max(1e-9, first)) / (std*Math.sqrt(lastN.length)) : 0;

  // combine into a micro-trend score
  let score = 0;
  score += Math.sign(pct) * Math.min(2, z);                        // net move vs noise
  score += (aboveVWAP ? 0.7 : -0.7);                               // VWAP anchor
  score += ((ups-downs)/Math.max(1, lastN.length-1)) * 0.8;        // bar consistency
  score += Math.tanh(slopePctPerHour/2.0) * 0.6;                   // gentle slope influence

  // classify
  let dir='Neutral', cls='warn';
  if(score >= 1.1){ dir='Bullish'; cls='ok'; }
  else if(score <= -1.1){ dir='Bearish'; cls='bad'; }

  // short reasons string
  const reasons = [
    `${pct>=0?'+':''}${pct.toFixed(2)}% / ${minutesDesired}m`,
    `${aboveVWAP?'above':'below'} VWAP`,
    `${ups}/${lastN.length-1} up-bars`,
    `${slopePctPerHour>=0?'+':''}${slopePctPerHour.toFixed(2)}%/hr slope`
  ].join(' • ');

  return {dir, cls, pct, score, reasons};
}


    function setLegend(el){
      if(!el) return;
      el.innerHTML = `
        <span class="item"><span class="swatch" style="background:#6abd74"></span> Up candle</span>
        <span class="item"><span class="swatch" style="background:#e05d5d"></span> Down candle</span>
        <span class="item"><span class="swatch line" style="color:#6424ac"></span> Close line</span>
        <span class="item"><span class="swatch line dashed" style="color:#7424ac"></span> VWAP (proxy)</span>`;
    }

    /* ---------------- Prediction (new purple blip) ---------------- */
    function marketPrediction(info, bars){
      if(!info?.ok || !bars?.length) return {label:'Neutral', conf:0.5, text:'Market bias unclear'};
      const N = Math.min(15, bars.length);
      const lastN = bars.slice(-N);
      const vwapArr = computeVWAP(lastN);
      const last = lastN.at(-1).c; const vwap = vwapArr.at(-1);
      let score = 0;
      // Direction & slope
      if(info.direction==='Uptrend') score += 1; else if(info.direction==='Downtrend') score -= 1;
      score += Math.tanh(info.slopePctPerHour/1.2); // smooth contribution
      // Above/below VWAP
      if(last > vwap) score += 0.6; else score -= 0.6;
      // Recent momentum
      let ups=0,downs=0; for(let i=1;i<lastN.length;i++){const d=lastN[i].c-lastN[i-1].c; if(d>0) ups++; else if(d<0) downs++;}
      if(ups>downs) score += 0.4; else if(downs>ups) score -= 0.4;
      // Volatility: calmer = lower confidence
      const volAdj = Math.max(0.35, Math.min(1, info.busyLabel==='Busy'?1:0.6));
      const conf = Math.max(0.5, Math.min(0.95, (0.6 + Math.abs(score)/3) * volAdj));
      const label = score>0.25? 'Bullish' : (score<-0.25? 'Bearish' : 'Range/Neutral');
      const text = label==='Bullish' ? 'likely to stay bullish' : (label==='Bearish' ? 'may turn/continue bearish' : 'likely range-bound');
      // Forecast the next 5-minute candle body based on the bias strength relative to volatility.
      let forecast;
      const absScore = Math.abs(score);
      if(absScore>1.2) forecast = (score>0 ? 'strong green' : 'strong red');
      else if(absScore>0.5) forecast = (score>0 ? 'green' : 'red');
      else forecast = 'doji/small candle';
      return {label,conf,text,forecast};
    }

    let trendRun=0;
    async function buildTrend(markets){
      const run=++trendRun;
      const etf=FUTURES_TO_ETF[markets[0]||'ES']||'SPY';
      trendSymEl.textContent=etf; trendTimeEl.textContent='Checking…';
      trendSummaryEl.innerHTML='<span class="spinner"></span> Loading 1-minute bars...'; trendAdviceEl.innerHTML='';
      try{
        const all=await fetchIntraday(etf); if(run!==trendRun)return; const stale=showBarTime(all,etf,trendTimeEl); try{ setMarketStatusFrom(all.regStart, all.regEnd, etf); }catch(_){} const sessionBars=filterToSession(all.bars, all.regStart, all.regEnd); const win=selectWindow(sessionBars,trendMinutes); const info=statsTrend(win);
        if(stale || !info.ok){
          busyTrackerTick(false);
          trendSummaryEl.textContent=stale?'Last session shown. Trend signals paused until new bars arrive.':'Trend unavailable · '+info.reason;
          drawTrend(trendCanvas,win);return;
        }
        busyTrackerTick(info.busyLabel==='Busy');
        const dirPill=`<span class="pill ${info.dirClass}"><i class="fa-solid fa-arrow-trend-${info.direction==='Downtrend'?'down':'up'}"></i> ${info.direction}</span>`;
        const busyPill=`<span class="pill ${info.busyClass}"><i class="fa-solid fa-bolt"></i> ${info.busyLabel}</span>`;
        const pctStr=`${info.pct>=0?'▲':'▼'} ${info.pct.toFixed(2)}%`;
        const slopeStr=`${info.slopePctPerHour>=0?'+':''}${info.slopePctPerHour.toFixed(2)}%/hr slope`;
        const volStr=`σ(1m) ${(info.std*100).toFixed(3)}% • Vol ratio ${info.volRatio.toFixed(2)}×`;
        trendSummaryEl.innerHTML=`${dirPill} ${busyPill}<div style="margin-top:8px" class="muted">${pctStr} • ${slopeStr} • ${volStr}</div>`;
        drawTrend(trendCanvas,win, lastBarProgress(win));
        setLegend(trendLegend);
        const advice=tradeSuggestion(info);
        trendAdviceEl.innerHTML=`<div class="pill autoscroll" id="trendRecPill" style="margin-top:10px;background:#2b2a31;border-color:#3a3941"><i class="fa-solid fa-lightbulb"></i>&nbsp; ${advice.text}</div><div class="muted" style="margin-top:6px;font-size:12px">Disclaimer: This summary is generated solely from current market data in this app and is for informational purposes only. It is not financial advice.</div>`; if (window.matchMedia('(max-width: 520px)').matches) { applyMarquee(document.getElementById('trendRecPill')); }
        const refEl=document.getElementById('trendRef'); if(refEl){refEl.textContent=new Date().toLocaleTimeString();refEl.classList.remove('flash');void refEl.offsetWidth;refEl.classList.add('flash')}
      }catch(e){
        if(run!==trendRun)return;
        unavailable();
        trendTimeEl.textContent='No current bar';
        trendSummaryEl.textContent='Data unavailable. Check the connection and retry.';
        drawTrend(trendCanvas,[]);
      }
    }

    /* ---------------- Risk ---------------- */
    let riskMode='conservative';
    const riskModeSeg=document.getElementById('riskModeSeg');
    let riskCandlesN=3;
    const riskCandles=document.getElementById('riskCandles'), riskCandlesLabel=document.getElementById('riskCandlesLabel');
    // Track previous and pending values for the candles slider
    let prevSliderValue=parseInt(riskCandles?.value||'3',10)||3;
    let pendingSliderValue=null;
    // Flag to remember if the user has already accepted moving the candles slider.
    // Once set to true, further slider changes will skip confirmation and update immediately.
    let sliderConfirmed=false;

    // Update the position of the candles label so it sits above the slider
    // knob.  Called whenever the slider value or layout changes.
    function updateSliderBubble(){
      if(!riskCandles || !riskCandlesLabel) return;
      const min = parseInt(riskCandles.min,10)||0;
      const max = parseInt(riskCandles.max,10)||1;
      const val = parseInt(riskCandles.value,10)||min;
      const percent = (val - min) / Math.max(1, (max - min));
      // Compute horizontal offset relative to the slider row.  We use
      // boundingClientRect so that we subtract the row’s left position.
      const sliderRect = riskCandles.getBoundingClientRect();
      const rowRect    = riskCandles.parentElement.getBoundingClientRect();
      const width      = sliderRect.width;
      const left       = (sliderRect.left - rowRect.left) + percent * width;
      riskCandlesLabel.style.left = `${left}px`;
    }

    if(riskModeSeg){
      riskModeSeg.addEventListener('click',e=>{
        const btn=e.target.closest('.segbtn'); if(!btn) return;
        riskMode=btn.dataset.mode||'conservative';
        Array.from(riskModeSeg.querySelectorAll('.segbtn')).forEach(b=>b.classList.toggle('active',b===btn));
        const m=getSelectedFutures(); buildRisk(m.length?m:['ES']);
      });
    }
    if(riskCandles){
      const syncLabel=()=>{ riskCandlesLabel.textContent=`${riskCandles.value} candles`; };
      // Update label but do not commit value until confirmed
      riskCandles.addEventListener('input',()=>{
        // Reflect the live slider value in the label as the user drags, without committing.
        const val = parseInt(riskCandles.value,10) || prevSliderValue;
        riskCandlesLabel.textContent = `${val} candles`;
      });
      riskCandles.addEventListener('change',(e)=>{
        const newVal=parseInt(e.target.value,10)||3;
        if(newVal===prevSliderValue) { return; }
        // If the user has already confirmed slider changes, apply immediately without asking again.
        if(sliderConfirmed){
          prevSliderValue = newVal;
          riskCandles.value = newVal;
          // Update label to reflect new value
          if(riskCandlesLabel) riskCandlesLabel.textContent = `${newVal} candles`;
          // Immediately rebuild risk with new slider
          const sel=getSelectedFutures();
          buildRisk(sel.length? sel : ['ES']);
          return;
        }
        // Otherwise, show confirmation. Save pending value and revert slider display back to previous
        pendingSliderValue = newVal;
        riskCandles.value = prevSliderValue;
        syncLabel();
        const modal=document.getElementById('sliderConfirm');
        if(modal){
          modal.style.display='flex';
          // Bind click handlers to Accept and Cancel when modal shows.
          const acc=document.getElementById('sliderAccept');
          const can=document.getElementById('sliderCancel');
          if(acc){
            acc.onclick = () => {
              // commit the pending value and mark as confirmed
              if(typeof pendingSliderValue==='number') prevSliderValue = pendingSliderValue;
              sliderConfirmed = true;
              riskCandles.value = prevSliderValue;
              if(riskCandlesLabel) riskCandlesLabel.textContent = `${prevSliderValue} candles`;
              modal.style.display='none';
              const sel2=getSelectedFutures();
              buildRisk(sel2.length? sel2 : ['ES']);
            };
          }
          if(can){
            can.onclick = () => {
              modal.style.display='none';
              riskCandles.value = prevSliderValue;
              if(riskCandlesLabel) riskCandlesLabel.textContent = `${prevSliderValue} candles`;
            };
          }
        }
      });
      // Initial sync
      syncLabel();
    }

    // (Removed direct binding of sliderAccept/sliderCancel here; handlers are bound when the modal opens.)

    function lastNSignal(bars,N){
      const seg=(bars||[]).slice(-N); if(seg.length<N) return {text:'Recommend: <b>Wait</b> (need more bars)',action:'Wait',pct:0,up:false,dn:false};
      let up=true,dn=true; for(let i=1;i<seg.length;i++){if(!(seg[i].c>seg[i-1].c)) up=false; if(!(seg[i].c<seg[i-1].c)) dn=false;}
      const pct=((seg.at(-1).c - seg[0].c)/seg[0].c)*100;
      const base=0.05, thresh=base*(N/3);
      if(up && pct>=thresh) return {text:`Recommend: <b>Buy</b> (Aggressive: last ${N} ↑, +${pct.toFixed(2)}%)`,action:'Buy',pct,up:true,dn:false};
      if(dn && pct<=-thresh) return {text:`Recommend: <b>Sell</b> (Aggressive: last ${N} ↓, ${pct.toFixed(2)}%)`,action:'Sell',pct,up:false,dn:true};
      return {text:`Recommend: <b>Wait</b> (Aggressive: mixed/insufficient move)`,action:'Wait',pct,up:false,dn:false};
    }
    function conservativeSignal(info,bars,N){
      const seg=(bars||[]).slice(-N); if(seg.length<N||!info?.ok) return {text:'Recommend (Conservative): <b>Wait</b> (insufficient data)',action:'Wait'};
      let up=true,dn=true; for(let i=1;i<seg.length;i++){if(!(seg[i].c>seg[i-1].c)) up=false; if(!(seg[i].c<seg[i-1].c)) dn=false;}
      const pct=((seg.at(-1).c - seg[0].c)/seg[0].c)*100;
      const base=0.05, thresh=base*(N/3)*1.6;
      const alignUp = (info.direction==='Uptrend');
      const alignDn = (info.direction==='Downtrend');
      const busyOk  = (info.busyLabel==='Busy');

      if(up && pct>=thresh && (alignUp || busyOk)) return {text:`Recommend (Conservative): <b>Buy</b> (+${pct.toFixed(2)}% over ${N}m, aligned)`,action:'Buy'};
      if(dn && pct<=-thresh && (alignDn || busyOk)) return {text:`Recommend (Conservative): <b>Sell</b> (${pct.toFixed(2)}% over ${N}m, aligned)`,action:'Sell'};
      return {text:`Recommend (Conservative): <b>Wait</b> (safer bias)`,action:'Wait'};
    }
    function leanWindow(bars, minutesDesired){
      const lastN=(bars||[]).slice(-minutesDesired);
      if(lastN.length<2) return null;
      const first=lastN[0].c,last=lastN.at(-1).c; const pct=((last-first)/first)*100;
      let ups=0,downs=0; for(let i=1;i<lastN.length;i++){const d=lastN[i].c-lastN[i-1].c; if(d>0) ups++; else if(d<0) downs++;}
      const dir=(pct>0 || (Math.abs(pct)<1e-9 && ups>=downs))?'Bullish':'Bearish';
      const cls=dir==='Bullish'?'ok':'bad'; return {dir,cls,pct};
    }

    let riskRun=0;
    async function buildRisk(markets){
      const run=++riskRun;
      const etf=FUTURES_TO_ETF[markets[0]||'ES']||'SPY';
      riskSymEl.textContent=etf; riskTimeEl.textContent='Checking…';
      // No need to reposition the candles label; it sits next to the mode buttons.
      riskSummaryEl.innerHTML='<span class="spinner"></span> Loading 1-minute bars...'; riskAdviceEl.innerHTML='';
      try{
        const all=await fetchIntraday(etf); if(run!==riskRun)return; const stale=showBarTime(all,etf,riskTimeEl); try{ setMarketStatusFrom(all.regStart, all.regEnd, etf); }catch(_){}
        const sessionBars=filterToSession(all.bars, all.regStart, all.regEnd);
        const win=selectWindow(sessionBars,trendMinutes);
        const info=statsTrend(win);
        if(stale || !info.ok){
          riskSummaryEl.textContent=stale?'Last session shown. Risk alerts paused until new bars arrive.':'Risk unavailable · '+info.reason;
          drawTrend(riskCanvas,win);return;
        }
        const dirPill=`<span class="pill ${info.dirClass}"><i class="fa-solid fa-arrow-trend-${info.direction==='Downtrend'?'down':'up'}"></i> ${info.direction}</span>`;
        const busyPill=`<span class="pill ${info.busyClass}"><i class="fa-solid fa-bolt"></i> ${info.busyLabel}</span>`;
        const pctStr=`${info.pct>=0?'▲':'▼'} ${info.pct.toFixed(2)}%`;
        const slopeStr=`${info.slopePctPerHour>=0?'+':''}${info.slopePctPerHour.toFixed(2)}%/hr slope`;
        const volStr=`σ(1m) ${(info.std*100).toFixed(3)}% • Vol ratio ${info.volRatio.toFixed(2)}×`;
        riskSummaryEl.innerHTML=`${dirPill} ${busyPill}<div style="margin-top:8px" class="muted">${pctStr} • ${slopeStr} • ${volStr}</div>`;
        drawTrend(riskCanvas,win, lastBarProgress(win));
        setLegend(riskLegend);

        const N = Math.max(3, Math.min(15, riskCandlesN||3));
        if(win.length<N){riskAdviceEl.textContent='Waiting for enough bars for this candle setting.';return;}
        let M = Math.min(6, win.length);
        if (M < 3) M = Math.min(3, win.length);

        let rec; if(riskMode==='aggressive'){ rec = lastNSignal(win, N); } else { rec = conservativeSignal(info, win, N); }
        // After computing the basic recommendation, perform breakout failure checks and append trade plan.
        {
          const seg=(win||[]).slice(-N);
          if(seg.length===N && rec && (rec.action==='Buy' || rec.action==='Sell')){
            let trigger=false;
            // Determine if the move has retraced beyond a volatility-scaled threshold; if so, revert to Wait.
            if(rec.action==='Buy'){
              let maxClose=-Infinity,lastClose=-Infinity;
              for(const b of seg){ if(b.c>maxClose) maxClose=b.c; }
              lastClose=seg.at(-1).c;
              const thresh=(info.std||0.0008)*3; // volatility-scaled threshold
              if(maxClose>0 && ((maxClose-lastClose)/maxClose)>thresh) trigger=true;
            } else if(rec.action==='Sell'){
              let minClose=Infinity,lastClose=Infinity;
              for(const b of seg){ if(b.c<minClose) minClose=b.c; }
              lastClose=seg.at(-1).c;
              const thresh=(info.std||0.0008)*3;
              if(minClose>0 && ((lastClose-minClose)/minClose)>thresh) trigger=true;
            }
            if(trigger){
              rec.action='Wait';
              rec.text=`Recommend: <b>Wait</b> (breakout retraced)`;
            }
            // Append trade management plan if still actionable
            if(rec.action==='Buy' || rec.action==='Sell'){
              const plan = riskMode==='aggressive' ? 'tight stop; partial profit & runner management' : 'loose stop; scaled targets';
              rec.text += ` – Plan: ${plan}`;
            }
          }
        }
        // Insert the recommendation pill and disclaimer.  Center the pill horizontally
        // within the advice container by using auto margins.
        // Build only the recommendation pill inside riskAdvice.  We'll move the disclaimer
        // outside and group the prediction/lean pills together on one line.
        riskAdviceEl.innerHTML = `
          <div class="pill autoscroll" id="riskRecPill" style="display:inline-flex;margin-top:10px;background:#2b2a31;border-color:#3a3941">
            <i class="fa-solid fa-lightbulb"></i>&nbsp; ${rec.text}
          </div>
        `;
        // Convert long recommendation text into a marquee if overflowing
        if (window.matchMedia('(max-width: 520px)').matches) { if (window.matchMedia('(max-width: 520px)').matches) { applyMarquee(document.getElementById('riskRecPill')); } }

        // NEW: Prediction blip (purple)
        const pred = marketPrediction(info, win);
        try{ notifCheckPred(etf, pred, info); }catch(_){}
        const pctConf = Math.round(pred.conf*100);
        const predEl = document.createElement('button');
        predEl.className='pill accent'; predEl.id='riskPredPill'; predEl.style.cursor='pointer'; predEl.title='Tap to see why';
        predEl.innerHTML = `<i class="fa-solid fa-crystal-ball"></i>&nbsp; Bias: <b>${pred.label}</b> <span class="muted" style="margin-left:6px">(score ${pctConf}/100)</span> <span class="muted" style="margin-left:6px">Next 5m: ${pred.forecast}</span>`;

        // Container for prediction and lean pills on the same line
        const pillRow = document.createElement('div');
        pillRow.style.display = 'flex';
        pillRow.style.gap = '8px';
        pillRow.style.flexWrap = 'wrap';
        pillRow.style.marginTop = '8px';
        // Attach click handler directly to the prediction pill before appending
        predEl.addEventListener('click', () => {
          const lastN = win.slice(-Math.min(15, win.length));
          const vwapArr = computeVWAP(lastN);
          const last = lastN.at(-1)?.c;
          const vwapVal = vwapArr.at(-1);
          let parts = [];
          parts.push(`Trend bias: <b>${info.direction}</b> (${info.direction==='Uptrend'?'+1':'Downtrend'==='Downtrend'?'-1':'0'} to score)`);
          parts.push(`Slope contribution: <b>${info.slopePctPerHour.toFixed(2)}%/hr</b> (tanh scaled)`);
          parts.push(`Price vs VWAP: <b>${last>vwapVal?'above':'below'}</b> VWAP`);
          let ups=0, downs=0;
          for(let i=1;i<lastN.length;i++){
            const d = lastN[i].c - lastN[i-1].c;
            if(d>0) ups++; else if(d<0) downs++;
          }
          parts.push(`Recent momentum: <b>${ups} up</b> vs <b>${downs} down</b>`);
          parts.push(`Confidence adjustment: tape is <b>${info.busyLabel}</b>`);
          openExplain({ title:'How this score works', html:`<p>Bias: <b>${pred.label}</b> · ${Math.round(pred.conf*100)}/100. This rule-based score does not measure your odds of a profitable trade.</p><ul style='margin-top:6px'>${parts.map(p=>`<li>${p}</li>`).join('')}</ul>` });
        });
        pillRow.appendChild(predEl);
        // We'll attach the recommendation pill handler after appending the pill row
    

        
const lean = leanWindowSmart(win, M);
if(lean){
  const pctStr = `${lean.pct>=0?'+':''}${lean.pct.toFixed(2)}%`;
  const extra = document.createElement('button');
  extra.className = `pill ${lean.cls}`;
  extra.title = `Score ${lean.score.toFixed(2)} • ${lean.reasons}`;
  extra.innerHTML =
    `<i class="fa-solid fa-clock-rotate-left"></i>&nbsp; Last <b>${M}m</b>: <b>${lean.dir}</b> (${pctStr}) ` +
    `<span class="muted" style="margin-left:6px">score ${lean.score.toFixed(2)}</span>`;
  extra.style.cursor='pointer';
  extra.addEventListener('click', ()=> {
    try {
      openExplain({
        title: 'Why this lean?',
        html: `<p><b>${lean.dir}</b> • score ${lean.score.toFixed(2)}</p>
               <ul style='margin-top:6px'>
                 ${lean.reasons.split(' • ').map(s=>`<li>${s}</li>`).join('')}
               </ul><p class='muted' style='margin-top:8px'>Interpretation: around <b>+1.1</b> is Bullish and <b>-1.1</b> is Bearish. Higher positive = stronger bull; more negative = stronger bear.</p>`
      });
    } catch(_) {}
  });
  pillRow.appendChild(extra);
}

        // Append the row of prediction/lean pills to the advice container
        riskAdviceEl.appendChild(pillRow);

        // Attach click handler to the recommendation pill after it exists.  We bind
        // this here because the element is inserted via innerHTML above.  When
        // clicked, it explains why the recommendation was given.
        {
          const recEl2 = document.getElementById('riskRecPill');
          if(recEl2){
            recEl2.onclick = () => {
              let logic='';
              if(riskMode==='aggressive'){
                logic = `Mode: <b>Aggressive</b> • Last <b>${N}</b> bars checked for consecutive moves.<br>Δ over window: <b>${rec.pct>=0?'+':''}${(rec.pct||0).toFixed(2)}%</b>.`;
              } else {
                logic = `Mode: <b>Conservative</b> • Aligns with window trend & tape.<br>Direction: <b>${info.direction}</b> • Tape: <b>${info.busyLabel}</b> • Δ window: <b>${info.pct>=0?'+':''}${info.pct.toFixed(2)}%</b>.`;
              }
              openExplain({ title:'Why this recommendation?', html:`<p>${rec.text}</p><p class='muted'>${logic}</p>` });
            };
            // Reapply marquee on mobile if needed after binding
            if(window.matchMedia('(max-width: 520px)').matches) { applyMarquee(recEl2); }
          }
        }

        // Move the disclaimer to just above the last refreshed row.  We create or update
        // a dedicated element with id=riskDisclaimer for this.
        {
          const refEl=document.getElementById('riskRef');
          if(refEl){
            const refRow=refEl.parentElement;
            let disc=document.getElementById('riskDisclaimer');
            if(!disc){
              disc=document.createElement('div');
              disc.id='riskDisclaimer';
              disc.className='muted';
              disc.style.marginTop='10px';
              disc.style.fontSize='12px';
              refRow.parentElement.insertBefore(disc, refRow);
            }
            disc.textContent='ETF proxy · Rule-based score, not a win probability. Verify live quotes independently.';
          }
        }
        const refEl=document.getElementById('riskRef'); if(refEl){refEl.textContent=new Date().toLocaleTimeString();refEl.classList.remove('flash');void refEl.offsetWidth;refEl.classList.add('flash')}
        riskWinEl.textContent=`${trendMinutes}m`;
        // Broadcast to listeners (e.g. Stock Watcher) with latest pills
        try{
          const recEl=document.getElementById('riskRecPill');
          const predEl=document.getElementById('riskPredPill');
          window.dispatchEvent(new CustomEvent('riskUpdate',{
            detail:{
              etf,
              recText:recEl?recEl.textContent.trim():'',
              predText:predEl?predEl.textContent.trim():''
            }
          }));
        }catch(_){ }
      }catch(e){
        if(run!==riskRun)return;
        unavailable();
        riskTimeEl.textContent='No current bar';
        riskSummaryEl.textContent='Data unavailable. Check the connection and retry.';
        drawTrend(riskCanvas,[]);
      }
    }

    /* ---------------- PnL chips ---------------- */
    const chipAK=document.getElementById('chipAK'), chipBG=document.getElementById('chipBG'), chipAKAll=document.getElementById('chipAKAll'), chipBGAll=document.getElementById('chipBGAll'), chipAKWrap=document.getElementById('chipAKWrap'), chipBGWrap=document.getElementById('chipBGWrap'); const chipAKAllWrap=document.getElementById('chipAKAllWrap'), chipBGAllWrap=document.getElementById('chipBGAllWrap');
    function setChipColor(elWrap,amount){
  elWrap.classList.remove('ok','bad','warn');
  const a = Number(amount)||0;
  if(a > 0) elWrap.classList.add('ok');
  else if(a < 0) elWrap.classList.add('bad');
  else elWrap.classList.add('warn');
}
    /* ---------------- Prep flow ---------------- */
    function startAnalyze({linksOnly=false}={}){const sel=getSelectedFutures();const markets=sel.length?sel:['ES','NQ'];showPrepHeader(markets);makeLinks(markets);if(!linksOnly)buildSummary(markets);else summaryEl.innerHTML=`<span class="muted">Choose Prep to load headlines and daily moves.</span>`;if(!linksOnly)prepOut.scrollIntoView({block:'start'})}

    /* ---------------- Events ---------------- */
    document.getElementById('start').addEventListener('click',()=>{setNav('nav-prep');setTab('prep');startAnalyze({linksOnly:false})});
    document.getElementById('runTrend').addEventListener('click',()=>{setNav('nav-trend');setTab('trend');const m=getSelectedFutures();buildTrend(m.length?m:['ES']);trendOut.scrollIntoView({block:'start'})});
    document.getElementById('runRisk').addEventListener('click',()=>{setNav('nav-risk');setTab('risk');const m=getSelectedFutures();buildRisk(m.length?m:['ES']);riskOut.scrollIntoView({block:'start'})});

    document.addEventListener('DOMContentLoaded',()=>{

      // Aligned 30s refresh: fires exactly at :00 and :30 to catch new minute bars
      function refreshAllCharts(){
        const m=getSelectedFutures();
        if(!document.hidden && trendOut.style.display!=='none')buildTrend(m.length?m:['ES']);
      }
      function scheduleAlignedRefresh(){
        const now=new Date();
        const s=now.getSeconds(), ms=now.getMilliseconds();
        const until = (30 - s % 30) * 1000 - ms;
        setTimeout(()=>{
          refreshAllCharts();
          setInterval(refreshAllCharts, 30000);
        }, Math.max(50, until));
      }

      // auto-scroll the top stat chips like a ticker
      const strip=document.querySelector('.statstrip'); if(strip && !window.matchMedia("(prefers-reduced-motion: reduce)").matches && window.matchMedia('(max-width: 520px)').matches) autoScrollContainer(strip, 18);
      initJournal();
      setTfActive(Number(localStorage.getItem('tp.window'))||15);
      setupMarkets();
      setTab("prep");
      startAnalyze({linksOnly:true});

      // Start aligned refresh loop
      scheduleAlignedRefresh();
      initBell();

      // Initial market status
      updateMarketStatusInitial();
      // Update on selection/bundle changes
      try{ document.getElementById('futures').addEventListener('change', ()=>updateMarketStatusInitial()); }catch(_){}

    });

    
    
    
    function ensureExplainBindings(){
      const m=document.getElementById('explainModal'); if(!m||m.dataset.bound==='1') return;
      m.dataset.bound='1';
      const c=document.getElementById('explainClose');
      const close=()=>{ m.style.display='none';m.returnTo?.focus(); };
      if(c){ c.addEventListener('click', (e)=>{ e.stopPropagation(); close(); }); }
      // click outside closes
      m.addEventListener('click', (e)=>{ if(e.target===m) close(); });
      // ESC closes
      window.addEventListener('keydown', (e)=>{ if(e.key==='Escape' && m.style.display!=='none') close(); });
    }
    function openExplain({title='Why?', html=''}){
      const m=document.getElementById('explainModal'); if(!m) return;
      ensureExplainBindings();
      const t=document.getElementById('explainTitle'); const b=document.getElementById('explainBody');
      t.textContent=title; b.innerHTML=html;
      m.returnTo=document.activeElement;
      m.style.display='flex';
      document.getElementById('explainClose').focus();
    }

    function applyMarquee(el, minDur=10, pxPerSec=50){
      if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      if(!el) return;
      // Only marquee if it would overflow
      if (el.scrollWidth <= el.clientWidth + 1) return;
      // If content fits, skip.
      const text = el.textContent.trim();
      if(!text) return;
      // Duplicate content for seamless loop
      el.classList.add('autoscroll');
      el.innerHTML = `<span class="track">${text}&nbsp;&nbsp;•&nbsp;&nbsp;${text}</span>`;
      // Duration proportional to content width
      requestAnimationFrame(()=>{
        const track = el.querySelector('.track');
        if(!track) return;
        const halfWidth = track.getBoundingClientRect().width/2;
        const dur = Math.max(minDur, halfWidth/pxPerSec);
        track.style.setProperty('--dur', dur+'s');
      });
    }
    function autoScrollContainer(el, pxPerSec=30){
      if(!el) return;
      el.style.scrollBehavior = 'auto';
      el.style.overflowX = 'auto';
      let last = performance.now();
      function step(t){
        const dt = (t-last)/1000; last = t;
        el.scrollLeft += pxPerSec * dt;
        if(el.scrollLeft >= el.scrollWidth - el.clientWidth - 1) el.scrollLeft = 0;
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

(function(){
  const riskCandles = document.getElementById('riskCandles');
  const riskCandlesLabel = document.getElementById('riskCandlesLabel');
  const fn = (typeof window.updateSliderBubble === 'function') ? window.updateSliderBubble : null;
  if(fn){ try{ fn(); }catch(e){} }
  if(riskCandles && fn){
    // guard against double-binding using a data-flag
    if(!riskCandles.dataset.bubbleWired){
      riskCandles.addEventListener('input', fn, {passive:true});
      riskCandles.dataset.bubbleWired = '1';
    }
  }
  // Always handle layout changes
  if(fn){ window.addEventListener('resize', fn); }
})();
;



(()=>{
  const ready = (fn)=>{
    if (document.readyState === 'complete' || document.readyState === 'interactive') { setTimeout(fn,0); }
    else { document.addEventListener('DOMContentLoaded', fn); }
  };
  ready(()=>{
    try {
      const setNav = window.setNav || (function(){});
      const el = (id)=>document.getElementById(id);

      const navSettings = el('nav-settings') || document.querySelector('[data-nav="nav-settings"]');
      const navPnL      = el('nav-pnl')      || document.querySelector('[data-nav="nav-pnl"]');
      const navPrepId   = 'nav-prep';

      const makeToggle = (node, showId)=>{
        if (!node) return;
        node.onclick = (ev)=>{
          try { ev.preventDefault(); } catch(e){}
          const isActive = node.classList.contains('active');
          setNav(isActive ? navPrepId : showId);
          return false;
        };
      };

      makeToggle(navSettings, 'nav-settings');
      makeToggle(navPnL, 'nav-pnl');
    } catch(e){ /* no-op */ }
  });
})();
;

(()=>{
  const safe = (fn)=>{ try{ fn(); }catch(_){} };
  const getActiveNavId = ()=>{
    const a = document.querySelector('#nav-trend.active,#nav-risk.active');
    return a?.id || a?.getAttribute?.('data-nav') || '';
  };
  const getSymbols = ()=>{
    // Try helper if present, else fallbacks
    let sel = [];
    try { if (typeof getSelectedFutures === 'function') sel = getSelectedFutures(); } catch(e){}
    if (!sel || (Array.isArray(sel) && sel.length===0)) {
      const guess = window.currentSymbol || window.lastSymbol || 'ES';
      sel = Array.isArray(guess) ? guess : [guess];
    }
    return sel;
  };

  // Delegate clicks on any [data-tf] buttons. Run after the app's handler.
  document.addEventListener('click', (ev)=>{
    const btn = ev.target.closest('[data-tf]');
    if (!btn) return;
    setTimeout(()=>{
      const navId = getActiveNavId();
      const syms = getSymbols();
      if (/nav-trend/.test(navId) && typeof window.buildTrend === 'function') {
        safe(()=>window.buildTrend(syms));
      } else if (/nav-risk/.test(navId) && typeof window.buildRisk === 'function') {
        safe(()=>window.buildRisk(syms));
      }
    }, 0);
  }, true);
})();
;

(()=>{
  const reapplyMarker = ()=>{
    try{
      if (typeof window.updateCandleMarker === 'function') { updateCandleMarker(); return; }
      if (typeof window.positionCandleMarker === 'function') { positionCandleMarker(); return; }
      if (typeof window.refreshMarker === 'function') { refreshMarker(); return; }
    }catch(_){}
  };
  document.addEventListener('risk:rendered', reapplyMarker);
  document.addEventListener('trend:rendered', reapplyMarker);
  // Fallback: after our forced rebuilds, try once on microtask
  setTimeout(reapplyMarker, 0);
})();
;

function selectInDOM(sym){
  const sel = document.getElementById("futures");
  if (!sel) return;
  let idx = -1;
  for (let i=0;i<sel.options.length;i++){
    const o = sel.options[i];
    const tok=(o.value||o.text||o.innerText||"").trim().split(/\s|—|-/)[0].toUpperCase();
    if (tok===sym){ o.selected=true; idx=i; } else { o.selected=false; }
  }
  if (idx>=0) sel.selectedIndex = idx;
  sel.dispatchEvent(new Event("input",{bubbles:true}));
  sel.dispatchEvent(new Event("change",{bubbles:true}));
}


(()=>{
  const row = document.getElementById('riskQuickTabs');
  if (!row) return;
  const legacy = document.getElementById('multiSymbolTabs');
  if (legacy) legacy.remove();

  const LS = {
    ORDER: 'quickTabs.order',
    LAST:  'quickTabs.last',
    REFRESH: 'quickTabs.refresh'
  };

  const norm = s => (s||'').toUpperCase().trim().replace(/[^A-Z0-9]/g,'').slice(0,4);
  const valid = s => Object.hasOwn(FUTURES_TO_ETF,s);

  let refreshTimer = null;

  function clearTimer(){
    if (refreshTimer){ try{ clearInterval(refreshTimer); }catch(_){ } refreshTimer=null; }
  }
  function startTimer(){
    clearTimer();
    const sel = row.querySelector('.qt-refresh');
    if (!sel) return;
    let v = sel.value || 'off';

    localStorage.setItem(LS.REFRESH, v);
    const n = parseInt(v, 10);
    const ms = Number.isFinite(n) ? n*1000 : 0; // supports 15/30/60/120/etc
    if (!ms) return;
    refreshTimer = setInterval(()=>{
      const active = row.querySelector('.tabbtn.active');
      const sym = active && active.dataset.sym;
      if (!sym) return;
      if(riskOut.style.display==='none' || document.hidden)return;
      try{ if (typeof window.buildRisk==='function') window.buildRisk([sym]); }catch(_){}
    }, ms);
  }

  function ensureControls(){
    let ctl = row.querySelector('.qt-controls');
    if (ctl) return ctl;
    ctl = document.createElement('div');
    ctl.className = 'qt-controls';

    // Add-symbol UI
    const add = document.createElement('div');
    add.className = 'qt-add';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.placeholder = 'SYM'; inp.maxLength = 4;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = '+ Add';
    btn.addEventListener('click', ()=>{
      const s = norm(inp.value);
      if (!valid(s)) { inp.setCustomValidity('Choose ES, NQ, YM, RTY, CL, GC, ZN or 6E'); inp.reportValidity(); inp.oninput=()=>inp.setCustomValidity(''); return; }
      ensureChip(s);
      activateChip(s);
      inp.value='';
    }, false);
    inp.addEventListener('keydown', (e)=>{ if (e.key==='Enter'){ e.preventDefault(); btn.click(); } });
    add.appendChild(inp); add.appendChild(btn);

    // Refresh dropdown (dynamic; includes 15s option)
    const sel = document.createElement('select');
    sel.className = 'qt-refresh';
    sel.innerHTML = ''
      + '<option value="off">Auto-refresh: Off</option>'
      + '<option value="15">Every 15s</option>'
      + '<option value="30">Every 30s</option>'
      + '<option value="60">Every 60s</option>'
      + '<option value="120">Every 120s</option>';
    let saved = localStorage.getItem(LS.REFRESH);
    if (!saved) saved = '30';
    sel.value = saved;
    sel.addEventListener('change', startTimer, false);

    ctl.appendChild(add);
    ctl.appendChild(sel);
    row.appendChild(ctl);
    // Clear button
    const clr = document.createElement('button');
    clr.type='button'; clr.className='qt-clear'; clr.textContent='Clear selected'; clr.title='Remove the active chip';
    clr.addEventListener('click', (e)=>{  const active = row.querySelector('.tabbtn.active');  if (!active) return;  active.remove();  try{ localStorage.removeItem(LS.LAST); }catch(_){ }  try{ saveOrder(); }catch(_){ }  markActive(null);}, false);
    ctl.insertBefore(clr, sel);

    // Start timer per saved preference
    startTimer();
    return ctl;
  }

  function selectedSymbolsFallback(){
    try{
      const sel = document.getElementById('futures');
      if (!sel) return [];
      const out = [];
      Array.from(sel.options).forEach(o=>{
        if (o.selected){
          const tok=(o.value||o.text||o.innerText||'').split(/[ \u2014-]/)[0];
          const n = norm(tok); if (n) out.push(n);
        }
      });
      return Array.from(new Set(out));
    }catch(_){ return []; }
  }
  function getSyms(){
    try { if (typeof getSelectedFutures==='function') { const a=getSelectedFutures(); if (Array.isArray(a)&&a.length) return Array.from(new Set(a.map(norm).filter(valid))); } } catch(_){}
    return selectedSymbolsFallback();
  }

  function markActive(sym){
    Array.from(row.querySelectorAll('.tabbtn')).forEach(b=>b.classList.toggle('active', b.dataset.sym===sym));
    if (sym) localStorage.setItem(LS.LAST, sym);
    startTimer(); // maintain refresh for current active
  }

  function activateChip(sym){
    try{ if (typeof selectInDOM==='function') selectInDOM(sym); }catch(_){}
    markActive(sym);
  }

  function ensureChip(sym){
    sym = norm(sym);
    if (!valid(sym)) return null;
    let b = row.querySelector('.tabbtn[data-sym="'+sym+'"]');
    if (!b){
      b = document.createElement('button');
      b.type='button'; b.className = 'tabbtn qt-chip'; b.dataset.sym=sym; b.textContent=sym;
      b.setAttribute('draggable','true');
      b.addEventListener('click', ()=>activateChip(sym), false);
      b.addEventListener('auxclick', (e)=>{ if (e.button===1){ e.preventDefault(); b.remove(); saveOrder(); } }, false);
      // Drag reorder
      b.addEventListener('dragstart', (e)=>{ e.dataTransfer.setData('text/plain', sym); e.dataTransfer.effectAllowed='move'; }, false);
      b.addEventListener('dragover', (e)=>{ e.preventDefault(); e.dataTransfer.dropEffect='move'; }, false);
      b.addEventListener('drop', (e)=>{
        e.preventDefault();
        const src = e.dataTransfer.getData('text/plain');
        if (!src || src===sym) return;
        const srcBtn = row.querySelector('.tabbtn[data-sym="'+src+'"]');
        if (!srcBtn) return;
        const rect = b.getBoundingClientRect();
        if (e.clientX < rect.left + rect.width/2){ row.insertBefore(srcBtn, b); } else { row.insertBefore(srcBtn, b.nextSibling); }
        saveOrder();
      }, false);
      row.insertBefore(b, row.querySelector('.qt-controls') || null);
    }
    return b;
  }

  function currentOrder(){
    return Array.from(row.querySelectorAll('.tabbtn')).map(b=>b.dataset.sym);
  }
  function saveOrder(){
    localStorage.setItem(LS.ORDER, JSON.stringify(currentOrder()));
  }
  function applySavedOrder(){
    try{
      const raw = localStorage.getItem(LS.ORDER); if (!raw) return;
      const desired = JSON.parse(raw); if (!Array.isArray(desired)) return;
      desired.forEach(sym=>{
        const b = row.querySelector('.tabbtn[data-sym="'+sym+'"]');
        if (b) row.insertBefore(b, row.querySelector('.qt-controls') || null);
      });
    }catch(_){}
  }

  function rebuildChips(prefer=null){
    ensureControls();
    const syms = getSyms();
    syms.forEach(ensureChip);
    applySavedOrder();
    const last = prefer || syms[0] || null;
    if (last && valid(last)){
      ensureChip(last);
      markActive(last);
    }
  }
  window.rebuildChips = rebuildChips;
    window.ensureChip = ensureChip;
    window.activateChip = activateChip;


  // Wire to Analyze (Risk)
  document.addEventListener('click', (ev)=>{
    const btn = ev.target && ev.target.closest('button,.btn,[role="button"]');
    if (!btn) return;
    const txt = (btn.textContent||'').toLowerCase();
    const looksAnalyzeRisk = btn.matches('[data-action="risk"]') || (txt.includes('analyze') && txt.includes('risk'));
    if (looksAnalyzeRisk) setTimeout(()=>rebuildChips(), 250);
  }, true);

  // Also rebuild when selection changes or bundles clicked
  window.addEventListener('change', (ev)=>{
    if (ev.target && ev.target.closest && ev.target.closest('#futures')) setTimeout(()=>rebuildChips(), 0);
  }, true);
  document.addEventListener('click', (ev)=>{
    const b = ev.target && ev.target.closest('[data-bundle]'); if (b) setTimeout(()=>rebuildChips(), 80);
  }, true);

  // Keyboard: Ctrl+Left/Right to cycle chips
  document.addEventListener('keydown', (e)=>{
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key!=='ArrowLeft' && e.key!=='ArrowRight') return;
    const chips = Array.from(row.querySelectorAll('.tabbtn'));
    if (!chips.length) return;
    const active = row.querySelector('.tabbtn.active');
    const idx = Math.max(0, chips.indexOf(active));
    e.preventDefault();
    const next = e.key==='ArrowLeft' ? (idx-1+chips.length)%chips.length : (idx+1)%chips.length;
    chips[next].click();
  }, true);

  // First load
  window.addEventListener('load', ()=>setTimeout(()=>rebuildChips(), 600));
})();
;

(()=>{
  function placeLabelRight(){
    try{
      const slider = document.getElementById('riskCandles');
      const label  = document.getElementById('riskCandlesLabel');
      if (!slider || !label) return;
      // Ensure label sits after slider and parent lays out horizontally
      const parent = slider.parentElement || slider.closest('div,section') || document.body;
      if (label.previousElementSibling !== slider){
        slider.after(label);
      }
      parent.style.display = 'flex';
      parent.style.alignItems = 'center';
      parent.style.gap = '8px';
      // Stop any previous absolute positioning
      label.style.left = 'auto';
      label.style.top = 'auto';
      label.style.transform = 'none';
      label.style.position = 'static';
    }catch(_){}
  }

  // Override bubble updater to only set text (no positioning)
  const safeOverride = ()=>{
    try{
      const prev = window.updateSliderBubble;
      window.updateSliderBubble = function(){
        try{
          const slider = document.getElementById('riskCandles');
          const label  = document.getElementById('riskCandlesLabel');
          if (!slider || !label) return;
          const v = parseInt(slider.value,10);
          label.textContent = (v||0) + (v===1?' candle':' candles');
          // keep static
          label.style.left='auto'; label.style.top='auto'; label.style.transform='none'; label.style.position='static';
        }catch(_){}
      };
    }catch(_){}
  };

  window.addEventListener('load', ()=>{ placeLabelRight(); safeOverride(); setTimeout(()=>{ try{window.updateSliderBubble&&window.updateSliderBubble();}catch(_){} }, 0); });
  window.addEventListener('resize', ()=>{ try{window.updateSliderBubble&&window.updateSliderBubble();}catch(_){} });
  document.addEventListener('input', (e)=>{ if (e && e.target && e.target.id==='riskCandles'){ try{ window.updateSliderBubble&&window.updateSliderBubble(); }catch(_){} } }, true);
})();
;

window.addEventListener('load', function(){
  try{
    var akW = document.getElementById('chipAKWrap');
    var akAll = document.getElementById('chipAKAll');
    if (akW && akAll && !akW.querySelector('.tag')){
      var t=document.createElement('span'); t.className='tag'; t.textContent='AK';
      akW.insertBefore(t, akAll);
    }
    var bgW = document.getElementById('chipBGWrap');
    var bgAll = document.getElementById('chipBGAll');
    if (bgW && bgAll && !bgW.querySelector('.tag')){
      var t2=document.createElement('span'); t2.className='tag'; t2.textContent='BG';
      bgW.insertBefore(t2, bgAll);
    }
  }catch(_){}
});
;

window.addEventListener('load', function(){
  try{
    var row = document.getElementById('riskQuickTabs');
    if (!row) return;
    document.querySelectorAll('.qt-chip').forEach(function(el){
      if (!row.contains(el)) el.remove();
    });
  }catch(_){}
});
;

// Keep Analyze buttons (Prep/Trend/Risk) visually "pressed" after click
(function(){
  function setAnalyzeActive(activeId){
    var ids = ['start','runTrend','runRisk'];
    ids.forEach(function(id){
      var el = document.getElementById(id);
      if(!el) return;
      var on = (id === activeId);
      el.classList.toggle('active', on);
      try{ el.setAttribute('aria-pressed', on ? 'true' : 'false'); }catch(_){}
    });
  }
  ['start','runTrend','runRisk'].forEach(function(id){
    var el = document.getElementById(id);
    if(!el) return;
    el.addEventListener('click', function(){ setAnalyzeActive(id); }, {capture:false, passive:true});
  });
})();
;

// Disable the global sticky-click from earlier for non-toggle buttons.
(function(){
  try{ localStorage.removeItem('GLASS_CLICKED_IDS'); }catch(_){}
  // On any click, if the element is not a known toggle, drop the 'clicked' class immediately.
  const toggles = new Set(['start','runTrend','runRisk','nav-prep','nav-trend','nav-risk','nav-settings','nav-pnl']);
  document.addEventListener('click', (ev)=>{
    const el = ev.target.closest('button, .btn, [role="button"], .tabbtn, .segbtn, input[type="button"], input[type="submit"]');
    if(!el) return;
    const isToggle = (el.id && toggles.has(el.id)) || el.classList.contains('tabbtn') || el.classList.contains('segbtn');
    if(!isToggle){
      // remove any leftover sticky class right after click
      setTimeout(()=>{ el.classList.remove('clicked'); }, 0);
    }
  }, true);
})();
;

(function(){
  const WATCH_KEY='STOCK_WATCH_ENABLED';
  const watchBtn=document.getElementById('nav-watch');
  function isEnabled(){ try{return localStorage.getItem(WATCH_KEY)==='1';}catch(_){return false;} }
  async function setEnabled(on){
    if(on){
      let granted=false;
      try {
        granted='Notification' in window && (Notification.permission==='granted' ||
          (Notification.permission==='default' && await Notification.requestPermission()==='granted'));
      } catch {}
      if(!granted){
        document.getElementById('sw_status').textContent='Notifications unavailable. Check browser permissions.';
        return false;
      }
      setNotifEnabled(true);
    }
    localStorage.setItem(WATCH_KEY,on?'1':'0');
    watchBtn.classList.toggle('active',on);
    return true;
  }
  function openWatchExplain(){
    const on=isEnabled();
    const html=`
      <div class="modal-head"><div class="icon"><i class="fa-regular fa-eye"></i></div><div class="title">Stock Watcher</div></div>
      <div class="row"><div class="left"><i class="fa-solid fa-bell"></i>Send a notification <b>each refresh</b> for the current Risk view.</div><input type="checkbox" aria-label="Watch the current Risk view" id="sw_on" ${on?'checked':''} /></div>
      <div class="row"><div class="left"><i class="fa-solid fa-chart-line"></i>Includes the risk summary and bias score for the active symbol.</div><span></span></div>
      <div class="row"><div class="left"><i class="fa-solid fa-filter"></i>Respects your selected symbols and timeframe.</div><span></span></div>
      <div class="hint">Uses your browser notifications. You may need to allow permission. Applies only while this tab is open.</div>
      <p id="sw_status" role="status"></p><div class="actions"><button class="btn" id="sw_save">Save</button><button class="btn secondary" id="sw_close">Close</button></div>`;
    if(typeof openExplain==='function'){
      openExplain({title:'',html});
      requestAnimationFrame(()=>{
        const $=s=>document.querySelector('#explainModal '+s);
        const tgl=$('#sw_on'), saveBtn=$('#sw_save'), closeBtn=$('#sw_close');
        if(saveBtn) saveBtn.onclick=async()=>{
          saveBtn.disabled=true;
          try{
            if(await setEnabled(tgl.checked))document.getElementById('explainModal').style.display='none';
          }finally{saveBtn.disabled=false}
        };
        if(closeBtn) closeBtn.addEventListener('click', ()=>{ const m=document.getElementById('explainModal'); if(m) m.style.display='none'; });
      });
    }
  }
  if(watchBtn){
    watchBtn.addEventListener('click', (e)=>{ e.preventDefault(); e.stopPropagation(); openWatchExplain(); });
    watchBtn.classList.toggle('active',isEnabled());
  }
  window.addEventListener('riskUpdate', (ev)=>{
    if(!isEnabled() || !notifyEnabled()) return;
    const rec = ev.detail?.recText || (document.getElementById('riskRecPill')?.textContent.trim() || '');
    const pred = ev.detail?.predText || (document.getElementById('riskPredPill')?.textContent.trim() || '');
    const body = [pred, rec].filter(Boolean).join('\n');
    if(body) notifyNow(`Stock Watch: ${ev.detail?.etf||''}`, body);
  });
  // keep existing riskUpdate listener if present; otherwise no-op
})();
;

(function(){
  const WATCH_KEY='STOCK_WATCH_ENABLED';
  function isWatchOn(){ try{ return localStorage.getItem(WATCH_KEY)==='1'; }catch(_){ return false; } }
  function syncWatchBtn(){
    const btn=document.getElementById('nav-watch');
    if(!btn) return;
    btn.classList.toggle('active', isWatchOn());
  }
  document.addEventListener('DOMContentLoaded', syncWatchBtn);
  // If the explain modal toggles the setting, reflect immediately
  document.addEventListener('change', function(e){
    if(e && e.target && (e.target.id==='sw_on')){ setTimeout(syncWatchBtn, 0); }
  }, true);
  // Expose if needed
  window.syncWatchBtn = syncWatchBtn;
})();
;


(function(){
  function findMarketHoursChip(){ return document.getElementById('schedule'); }
  function update(){
    const chip = findMarketHoursChip();
    if(!chip) return; // do nothing if it's not there
    const open = isTopstepOpen(new Date());
    chip.textContent = open ? 'Regular window' : 'Outside hours';
    chip.title = 'Typical Topstep hours only. Check for holidays and product exceptions.';
    chip.classList.remove('ok','bad','warn');
    chip.classList.add(open ? 'ok' : 'bad');
  }
  function start(){
    try{ update(); }catch(_){}
    const now = new Date();
    const ms = (60-now.getSeconds())*1000 - now.getMilliseconds() + 50;
    setTimeout(function(){ update(); setInterval(update, 60000); }, Math.max(200, ms));
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();


function setupMarkets(){
  const box=document.getElementById('marketGrid');
  const saved=(localStorage.getItem('tp.markets')||'ES,NQ').split(',');
  const options=[...futuresSel.options];
  for(const option of options){
    option.selected=saved.includes(option.value);
    const button=document.createElement('button');
    button.type='button';
    button.textContent=option.value;
    button.title=option.text;
    button.setAttribute('aria-label',option.text);
    const label=document.createElement('small');
    label.textContent=FUTURES_TO_ETF[option.value];
    button.append(label);
    button.onclick=()=>{
      if(option.selected && getSelectedFutures().length===1)return;
      option.selected=!option.selected;
      futuresSel.dispatchEvent(new Event('change',{bubbles:true}));
    };
    box.append(button);
  }
  function sync(){
    if(!getSelectedFutures().length) options[0].selected=true;
    const selected=getSelectedFutures();
    localStorage.setItem('tp.markets',selected.join(','));
    options.forEach((o,i)=>box.children[i].setAttribute('aria-pressed',o.selected));
    document.getElementById('primaryMarket').textContent=selected[0]+' → '+FUTURES_TO_ETF[selected[0]];
  }
  sync();
  futuresSel.addEventListener('change',()=>{
    sync();
    ++trendRun; ++riskRun; busyTrackerTick(false);
    const m=getSelectedFutures();
    if(trendOut.style.display!=='none')buildTrend(m);
    if(riskOut.style.display!=='none')buildRisk(m);
    ++prepRun;
    summaryEl.textContent='Run Prep to refresh this selection.';
    startAnalyze({linksOnly:true});
  });
}
if('serviceWorker' in navigator && location.protocol!=='file:'){
  navigator.serviceWorker.register('./sw.js').catch(()=>console.warn('Offline setup unavailable'));
}
