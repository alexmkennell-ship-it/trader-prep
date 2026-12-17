// One pass through the shared bars. The virtual portfolios have no broker methods.
const rules=[
 ['Trend','Buy when the 5-bar EMA rises above the 13-bar EMA. Exit on a reversal.'],
 ['RSI rebound','Buy when 7-bar RSI recovers above 30. Exit at 60 or higher.'],
 ['Breakout','Buy above the prior 10 highs on above-average volume. Exit below the prior five lows.'],
 ['VWAP reclaim','Buy a move back above session VWAP. Exit on a close below it.'],
 ['Buy & hold','Benchmark. Buy at the first open and keep the shares through the comparison.']
];
const round=n=>+n.toFixed(8);
function compare(days){
 const books=rules.map(([name,rule],id)=>({id,name,rule,cash:25,shares:0,basis:0,entry:null,equity:25,peak:25,drawdown:0,realized:0,wins:0,closed:0,curve:[25],fills:[],pending:null}));
 const labels=['Start'];
 let gaps=0,previousClose;
 function fill(b,side,p,bar,reason){
  const buying=side==='Buy',price=p*(buying?1.0005:0.9995);
  const qty=buying?Math.floor(b.cash/price*1e9)/1e9:b.shares;
  if(!qty)return;
  let pnl=null;
  if(buying){
   b.basis=qty*price;b.entry=price;b.start=bar.m;b.high=0;b.shares=qty;b.cash-=b.basis;
  }else{
   pnl=qty*price-b.basis;b.cash+=qty*price;b.realized+=pnl;
   b.closed++;if(pnl>0)b.wins++;b.shares=0;b.entry=null;b.basis=0;
  }
  b.fills.push({time:bar.t,side,price:round(price),qty,reason,pnl:pnl===null?null:round(pnl)});
 }
 for(const day of days){
  let fast,slow,prevRsi,priorVW,volume=0,total=0;
  const history=[];
  for(const bar of day.bars){
   const {o,h,l,c,v,m,t}=bar;
   if(![o,h,l,c,v,m].every(Number.isFinite)||l<=0||l>Math.min(o,c)||h<Math.max(o,c)||v<=0||m<day.open||m>=day.close||t<=previousClose)throw Error('Invalid market bar');
   previousClose=t;
   const prev=history.at(-1);
   if(m!==(prev?prev.m+5:day.open))gaps++;
   if(books[4].shares===0)fill(books[4],'Buy',o,bar,'First available open');
   for(const b of books.slice(0,4)){
    if(m>=day.close-5){
     if(b.shares)fill(b,'Sell',o,bar,'Scheduled session exit');
    }else if(b.pending){
     fill(b,b.shares?'Sell':'Buy',o,bar,b.pending);
    }
    b.pending=null;
   }
   const before=fast-slow;
   fast=prev?fast+(c-fast)/3:c;
   slow=prev?slow+(c-slow)/7:c;
   total+=(bar.vw>0?bar.vw:(h+l+c)/3)*v;volume+=v;
   const vw=total/volume;
   const ten=history.slice(-10),seven=history.slice(-7).concat(bar);
   let rsi;
   if(seven.length===8){
    let up=0,down=0;
    for(let j=1;j<8;j++){const diff=seven[j].c-seven[j-1].c;up+=Math.max(diff,0);down+=Math.max(-diff,0)}
    rsi=up+down?100*up/(up+down):50;
   }
   const buy=[
    history.length>=13&&before<=0&&fast>slow,
    prevRsi<=30&&rsi>30,
    ten.length===10&&c>Math.max(...ten.map(x=>x.h))&&v>ten.reduce((a,x)=>a+x.v,0)/10,
    history.length>=5&&prev.c<=priorVW&&c>vw
   ];
   const sell=[fast<slow,rsi>=60,c<Math.min(...ten.slice(-5).map(x=>x.l)),c<vw];
   for(const b of books){
    b.equity=b.cash+b.shares*c;b.peak=Math.max(b.peak,b.equity);
    b.drawdown=Math.max(b.drawdown,1-b.equity/b.peak);
    b.curve.push(round(b.equity));
    if(b.id===4)continue;
    if(b.shares){
     if(m+5-b.start>=30){
      b.high=Math.max(b.high,c);
      if(c*.9995<=b.entry)b.pending='30 min · no net gain';
      else if(c<=b.high*.995)b.pending='0.5% trailing exit';
     }else if(c<=b.entry*.99)b.pending='1% loss signal';
     else if(c>=b.entry*1.02)b.pending='2% gain signal';
     else if(sell[b.id])b.pending=b.name+' exit';
    }else if(buy[b.id]&&m<day.close-10)b.pending=b.name+' entry';
   }
   priorVW=vw;prevRsi=rsi;history.push(bar);labels.push(t);
  }
  // If the closing bar is missing, carry exposure and exit at the next observed open.
  if(day.complete)for(const b of books.slice(0,4))b.pending=b.shares?'Session exit after missing bar':null;
  if(day.complete&&history.at(-1)?.m!==day.close-5)gaps++;
 }
 return {labels,gaps,books:books.map(b=>({...b,net:round(b.equity-25),open:round(b.equity-25-b.realized)}))};
}
export {compare};
