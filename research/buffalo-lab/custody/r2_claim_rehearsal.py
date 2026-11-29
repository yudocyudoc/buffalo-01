"""Actual R2 conditional creation rehearsal, never a pilot authorization.
Two independent clients race for one isolated immutable rehearsal key.
No delete, overwrite, inference, live permit, or production claim namespace.
"""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from custody import R2, BUCKET

def claim(store, key, source):
    # Only a positively acknowledged conditional PUT can grant admission.
    # An existing identical object is NOT authorization to run again.
    assert key.startswith("sha256/rehearsal-claims/")
    result = store.call("put-object", "--bucket", BUCKET, "--key", key,
                        "--body", str(source), "--content-type", "application/json",
                        "--if-none-match", "*")
    if result.returncode == 0:
        return {"status":"CREATED","error_code":None}
    err = result.stderr.decode("utf-8", errors="replace")
    match = re.search(r"An error occurred \(([A-Za-z0-9_.-]+)\)", err)
    code = match.group(1) if match else "UNCLASSIFIED"
    # Do not infer conflict from nonzero exit. Denial is sufficient to prevent
    # admission; classify only explicit conditional errors as conflicts.
    return {"status":"CONFLICT" if code in ("PreconditionFailed","ConditionalRequestConflict","412","409") else "DENIED_OR_AMBIGUOUS","error_code":code}

def main():
    run = os.environ["GITHUB_RUN_ID"]
    attempt = os.environ["GITHUB_RUN_ATTEMPT"]
    assert re.fullmatch(r"[0-9]+", run) and re.fullmatch(r"[0-9]+", attempt)
    key = f"sha256/rehearsal-claims/g1-4b-{run}-{attempt}.json"
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        sources = [root / f"candidate-{i}.json" for i in range(2)]
        for i, path in enumerate(sources):
            path.write_bytes(json.dumps({"contract":"BUFFALO_R2_REHEARSAL_CLAIM_V1","run":run,"attempt":attempt,"candidate":i,"live_authorization":False},sort_keys=True,separators=(",",":")).encode())
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(claim, R2(), key, source) for source in sources]
            statuses = [f.result() for f in futures]
        assert sum(x["status"] == "CREATED" for x in statuses) == 1, statuses
        winner = next(i for i, x in enumerate(statuses) if x["status"] == "CREATED")
        row = {"key":key,"file":"rehearsal-claim.json"}
        readback = root / "first-read.json"
        R2().get(row,readback)
        expected = sources[winner].read_bytes()
        assert readback.read_bytes() == expected
        same = claim(R2(), key, sources[winner])
        different = claim(R2(), key, sources[1-winner])
        assert same["status"] != "CREATED" and different["status"] != "CREATED", (same,different)
        second = root / "second-read.json"
        R2().get(row,second)
        assert second.read_bytes() == expected
        print(json.dumps({"contract":"BUFFALO_R2_CONDITIONAL_CLAIM_REHEARSAL_V1","status":"PASS","key":key,"candidate_results":statuses,"same_body_replay":same,"different_body_replay":different,"readbacks":2,"sha256":hashlib.sha256(expected).hexdigest(),"bytes":len(expected),"live_authorization":False,"live_provider_calls":0},sort_keys=True))

if __name__ == "__main__":
    main()
