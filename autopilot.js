"use strict";
function replay(rows, mode="rules", settings={}) {
  const {capital=10000,budget=250,fee=0.65,stop=0.2,target=0.4,maxGapMs=300000,maxTrades=20}=settings;
  if(!["rules","graded","hold"].includes(mode)) throw Error("Unknown strategy");
  if(![capital,budget,fee,stop,target,maxGapMs,maxTrades].every(Number.isFinite)||capital<=0||budget<=0||fee<0||stop<=0||stop>=1||target<=0||maxGapMs<=0||!Number.isInteger(maxTrades)||maxTrades<1) throw Error("Invalid simulation settings");
  if(!Array.isArray(rows)||rows.length<2||rows.length>100000) throw Error("Provide 2–100,000 ordered quote rows");
  const contract=rows[0]?.contract;
  if(typeof contract!=="string"||!contract.trim()) throw Error("Contract identifier required");
  let previous=-Infinity;
  const data=rows.map((r,i)=>{
    if(!r||r.contract!==contract) throw Error("Use one contract per replay");
    const t=typeof r.time==="string"&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(r.time)?Date.parse(r.time):NaN;
    if(!Number.isFinite(t)||t<=previous) throw Error("Quote timestamps must be strictly increasing ISO times with timezone");
    previous=t;
    if(![r.bid,r.ask,r.volume,r.openInterest,r.buyShare].every(Number.isFinite)||r.bid<0||r.ask<=0||r.ask<r.bid||r.volume<0||r.openInterest<0||r.buyShare<0||r.buyShare>1) throw Error("Invalid quote/flow at row "+(i+1));
    if(r.grade!==undefined&&(!Number.isFinite(r.grade)||r.grade<0||r.grade>100)) throw Error("Grade must be 0–100");
    if(mode==="graded"&&r.grade===undefined) throw Error("Graded replay needs a precomputed grade on every row");
    return {...r,t};
  });
  let cash=capital,position=null,pending=null,peak=capital,drawdown=0;
  const trades=[],equity=[],decisions=[];
  const mark=r=>cash+(position?Math.max(0,r.bid*100*position.qty-fee*position.qty):0);
  function exit(r,reason){
    const p=position,net=r.bid*100*p.qty-fee*p.qty;
    cash+=net;
    trades.push({contract,entryTime:p.time,exitTime:r.time,quantity:p.qty,entryAsk:p.ask,exitBid:r.bid,fees:fee*2*p.qty,pnl:net-p.cost,reason});
    position=null;
  }
  for(let i=0;i<data.length;i++){
    const r=data[i],last=i===data.length-1;
    if(pending){
      const fresh=r.t-pending.t<=maxGapMs;
      if(pending.kind==="exit"&&position) exit(r,fresh?pending.reason:"gap exit (next available bid)");
      else if(pending.kind==="entry"&&!position&&!last&&fresh&&r.bid>0&&(r.ask-r.bid)/r.ask<=0.15&&trades.length<maxTrades){
        const qty=Math.floor(Math.min(budget,cash)/(100*r.ask+fee));
        if(qty>0){
          const cost=qty*(100*r.ask+fee);cash-=cost;position={qty,cost,ask:r.ask,time:r.time};
          decisions.push({time:r.time,action:"filled",reason:"next available ask"});
        }else decisions.push({time:r.time,action:"skipped",reason:"budget below one contract"});
      }else if(pending.kind==="entry") decisions.push({time:r.time,action:"skipped",reason:"stale, illiquid or final quote"});
      pending=null;
    }
    if(last&&position) exit(r,"end of replay liquidation");
    else if(position&&mode!=="hold"){
      const ret=(r.bid*100*position.qty-fee*position.qty-position.cost)/position.cost;
      if(ret<=-stop||ret>=target) pending={kind:"exit",t:r.t,reason:ret<=-stop?"stop threshold":"target threshold"};
    }else if(!position&&!last&&trades.length<maxTrades){
      const liquid=r.bid>0&&(r.ask-r.bid)/r.ask<=0.15;
      const flow=r.openInterest>0&&r.volume/r.openInterest>=2&&r.buyShare>=0.7;
      const pass=mode==="hold"?i===0:liquid&&flow&&(mode!=="graded"||r.grade>=80);
      if(pass){pending={kind:"entry",t:r.t};decisions.push({time:r.time,action:"signal",reason:mode==="hold"?"buy-and-hold comparator":mode==="graded"?"flow + supplied grade":"flow threshold"});}
    }
    const value=mark(r);peak=Math.max(peak,value);drawdown=Math.max(drawdown,(peak-value)/peak);equity.push({time:r.time,value});
  }
  return {mode,contract,capital,endingCash:cash,pnl:cash-capital,winRate:trades.length?trades.filter(x=>x.pnl>0).length/trades.length:null,maxDrawdown:drawdown,trades,equity,decisions};
}

function demoQuotes(){
  const bids=[1.00,1.02,1.09,1.30,1.52,1.45,1.20,1.15,0.84,0.78,0.80,1.04,1.25,1.48,1.40,1.30];
  return bids.map((bid,i)=>({contract:"SYNTHETIC-DEMO",time:new Date(Date.UTC(2026,0,5,15,i)).toISOString(),bid,ask:Math.round((bid+0.05)*100)/100,volume:[0,6,10].includes(i)?240:90,openInterest:100,buyShare:[0,6,10].includes(i)?0.85:0.5,grade:[0,10].includes(i)?90:65}));
}

if(typeof module!=='undefined') module.exports={replay,demoQuotes};
