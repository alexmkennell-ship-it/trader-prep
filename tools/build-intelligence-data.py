import json,pathlib,hashlib,sys
base=pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else pathlib.Path('../traderprep-status')
get=lambda n,f:json.loads((base/f'local-research-{n:02d}'/f).read_text())
def compact(x):
 if isinstance(x,dict): return {k:compact(v) for k,v in x.items() if k!='delays'}
 if isinstance(x,list): return [compact(v) for v in x]
 return x
labels={4:'Dense confirmation',5:'Stable return',6:'Boundary and retry',7:'Reserved verification',8:'Market intelligence',9:'Real-time regime detection'}
notes={4:'Dense3 failed independent synthetic consistency (4/5).',5:'No candidate qualified on reused paths.',6:'Stable boundary retry passed 5/5 discovery groups on reused paths; not verification.',7:'Stable boundary retry failed 3/5 fresh synthetic groups; no promotion.',8:'Perfect-label vs causal routing isolates recognition as a weakness. Compression has no qualifying strategy. Direction-only matched the simple direction control.',9:'One-minute baseline refresh improved modeled net 8% on reused diagnostic paths; none cleared the selection gate.'}
data={'schema':1,'asOf':'2026-12-26','scope':'Synthetic MES local research only; no live or validated real-world edge. All simulated sums are independent reset-capital sessions, not account P&L.','uniqueSyntheticSessions':106100,'newestBatch':9,'productionPromotion':False,'next':'Batch 10 — change detection and transition abstention','batches':[]}
for n in range(4,10):
 s=get(n,'summary.json')
 pools=s.get('pooled') or s.get('discoveryPools') or s.get('pools') or s['diagnostic']['pools']
 stage='Fresh synthetic verification' if n in [4,7] else 'Reused synthetic discovery / diagnostic'
 groupfile='verification.json' if n in [4,7] else 'discovery.json' if n in [5,6] else 'diagnostic.json'
 try:
  g=get(n,groupfile)
  groups=[{'model':x['model'],'seed':x['seed'],'n':x.get('sample',x.get('n')),'metrics':{k:{a:v for a,v in y['total'].items() if a in ['trades','stressTrades','base','stress','overshoots','shuffle','shuffleStress','direction','directionStress','baseHalves','stressHalves','wrongSignalTrades','wrongCpTrades']} for k,y in x['stats'].items()},'verdicts':x.get('verdicts')} for x in g]
 except Exception as e: groups=[]; print(n,e)
 # 09 includes fit gates and pooled classification/lag but strip long delay arrays.
 details=compact(s)
 p=base/f'TraderPrep_Local_Research_{n:02d}.zip'
 data['batches'].append({'batch':n,'title':labels[n],'stage':stage,'assessment':notes[n],'archive':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'pools':pools,'groups':groups,'details':details})
data['earlier']=[{'batch':2,'title':'Causal classifier','assessment':'20,000 unique synthetic paths; Failed Sweep verification passed 3/4, not promoted. Raw classification accuracy 69.3% vs hand-rule 36.7%. Mean-reverting precision fell to 6.3% during first 12 bars after a regime switch.'},{'batch':3,'title':'Transition guard','assessment':'20,000 unique synthetic paths; no candidate passed discovery. Dense three confirmations remained an exploratory hypothesis; cooldown comparator reduced transition exposure but did not meet improvement gates.'}]
pathlib.Path('research/intelligence-data.json').write_text(json.dumps(data,separators=(',',':')))
print('snapshot bytes',pathlib.Path('research/intelligence-data.json').stat().st_size)
