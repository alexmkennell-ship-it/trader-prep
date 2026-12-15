const test = require('node:test');
const assert = require('node:assert').strict;

const {isTopstepOpen,selectWindow,barDelayed}=require('../market.js');

test('midnight Central on Sunday is still weekend',()=>{
  assert.equal(isTopstepOpen(new Date('2026-12-13T06:30:00Z')),false);
});

test('five-minute delayed and invalid candles pause signals',()=>{
  assert.equal(barDelayed(0,299999),false);
  assert.equal(barDelayed(0,300000),true);
  assert.equal(barDelayed(NaN,300000),true);
  assert.equal(barDelayed(400000,300000),true);
});

test('historical and sparse series use the last candle as the time anchor',()=>{
  const bars=Array.from({length:60},(_,i)=>({t:i*60000}));
  assert.deepEqual(selectWindow(bars,15),bars.slice(-15));
  assert.deepEqual(selectWindow([bars[0],bars[59]],15),[bars[59]]);
  assert.deepEqual(selectWindow([],60),[]);
});

test('closed on Saturday', () => {
  const dt = new Date('2024-06-15T18:00:00Z'); // Saturday 13:00 CT
  assert.equal(isTopstepOpen(dt), false);
});

test('closed on Sunday before 5pm CT', () => {
  const dt = new Date('2024-06-16T21:00:00Z'); // Sunday 16:00 CT
  assert.equal(isTopstepOpen(dt), false);
});

test('open on Sunday after 5pm CT', () => {
  const dt = new Date('2024-06-16T23:00:00Z'); // Sunday 18:00 CT
  assert.equal(isTopstepOpen(dt), true);
});

test('closed during daily break', () => {
  const dt = new Date('2024-06-18T20:30:00Z'); // Tuesday 15:30 CT
  assert.equal(isTopstepOpen(dt), false);
});

test('closed Friday after 3:10pm CT', () => {
  const dt = new Date('2024-06-21T21:30:00Z'); // Friday 16:30 CT
  assert.equal(isTopstepOpen(dt), false);
});

test('open during regular hours', () => {
  const dt = new Date('2024-06-18T18:00:00Z'); // Tuesday 13:00 CT
  assert.equal(isTopstepOpen(dt), true);
});


test('daily prices retain their own dates and skip unfinished sessions',()=>{
  const {dailyPoints}=require('../market.js');
  const start=Date.parse('2026-12-14T14:30Z')/1000;
  const data={timestamp:[start-4*86400,start-3*86400,start],indicators:{quote:[{close:[101,null,108]}]},
    meta:{currentTradingPeriod:{regular:{start,end:start+23400}}}};
  assert.deepEqual(dailyPoints(data,start*1000+1000),[{date:'2026-12-10',close:101}]);
  assert.equal(dailyPoints(data,(start+23401)*1000).at(-1).date,'2026-12-14');
});
