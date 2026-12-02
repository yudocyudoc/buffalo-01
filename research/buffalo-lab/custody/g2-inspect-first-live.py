import hashlib,json,zipfile,sys
from pathlib import Path
p=Path(sys.argv[1])
with zipfile.ZipFile(p) as z:
    names=z.namelist()
    report=json.loads(z.read(next(n for n in names if n.endswith("bound-pilot-report.json"))))
    ledger=report["ledger"]
    receipts=ledger["transport_receipts"]
    native=[json.loads(x) for x in z.read(next(n for n in names if n.endswith("native-binding-receipts.jsonl"))).decode().splitlines()]
    attempts=ledger["attempts"]
    assert len(attempts)==len(receipts)==1
    response=receipts[0]["response"]
    assert hashlib.sha256(response.encode()).hexdigest()==receipts[0]["response_sha256"]
    r=json.loads(response)
    print(json.dumps({"run":46581226525,"status":report["status"],"attempts":len(attempts),"provider_started":sum(x.get("status")=="STARTED" for x in native),"provider_returned":sum(x.get("status")=="RETURNED" for x in native),"claim_key":ledger["quote_broker"]["claim"]["key"],"transport_status":receipts[0]["status"],"response_sha256":receipts[0]["response_sha256"],"usage":r.get("usage"),"response_keys":list(r),"model":r.get("model"),"finish_reason":r.get("choices",[{}])[0].get("finish_reason"),"slot_status":attempts[0]["status"],"reserved_nano_usd":attempts[0]["reserved"],"charged":attempts[0]["charged"]},indent=2))
