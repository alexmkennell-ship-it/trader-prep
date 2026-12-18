"""Estimate first; download historical data only after explicit confirmation."""
import argparse, datetime as dt, json, math, os
from pathlib import Path

def stamp(value):
    t=dt.datetime.fromisoformat(value.replace("Z","+00:00"))
    if t.tzinfo is None or t.second or t.microsecond:
        raise ValueError("Use timezone-aware minute timestamps")
    return t.astimezone(dt.timezone.utc)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--product",choices=["MES","MNQ","MYM","M2K"],default="MES")
    p.add_argument("--start",required=True)
    p.add_argument("--end",required=True)
    p.add_argument("--download",action="store_true")
    p.add_argument("--max-estimated-cost",type=float,default=.10)
    p.add_argument("--output",default="session.json")
    a=p.parse_args()
    start,end=stamp(a.start),stamp(a.end)
    if not dt.timedelta(minutes=17)<=end-start<=dt.timedelta(days=1) or end>dt.datetime.now(dt.timezone.utc):
        p.error("Choose a completed historical window of 17 minutes to 24 hours")
    if not math.isfinite(a.max_estimated_cost) or a.max_estimated_cost<0:
        p.error("Invalid cost limit")
    if not os.environ.get("DATABENTO_API_KEY"):
        p.error("Set DATABENTO_API_KEY privately")
    if a.download and Path(a.output).exists():
        p.error("Output already exists")
    import databento as db
    client=db.Historical()
    query=dict(dataset="GLBX.MDP3",schema="ohlcv-1m",symbols=[a.product+".v.0"],stype_in="continuous",start=start,end=end)
    cost=float(client.metadata.get_cost(**query))
    if not math.isfinite(cost) or cost<0:
        p.error("Invalid estimate")
    print(f"Estimated USD cost: {cost:.6f}")
    if not a.download:
        return
    if cost>a.max_estimated_cost:
        p.error("Estimate exceeds per-request cap")
    print("Actual cost may differ. Verify available credits and data rights.")
    if input("Type DOWNLOAD to authorize: ")!="DOWNLOAD":
        return
    df=client.timeseries.get_range(**query).to_df()
    bars=[]
    for ts,row in df.iterrows():
        bars.append(dict(time=ts.isoformat().replace("+00:00","Z"),instrumentId=int(row["instrument_id"]),**{k:float(row[k]) for k in ("open","high","low","close","volume")}))
    if not bars:
        p.error("No bars received")
    with Path(a.output).open("x",encoding="utf8") as f:
        json.dump(dict(source="databento",product=a.product,bars=bars,estimatedCostUsd=cost),f,allow_nan=False)
    print(f"Saved {len(bars)} bars privately. Do not publish licensed data.")
if __name__=="__main__":
    main()
