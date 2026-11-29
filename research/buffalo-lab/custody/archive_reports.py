"""Trusted-branch reconciliation of approved BRG reports, including failures.
No PR code checkout, no execution/extraction of ZIPs, no provider or simulator.
Stage with GH_TOKEN only; publish with the bucket's S3 credentials only.
"""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlencode
import zipfile
import custody

REPO_ID = 1465217885
BRG_ID = 434202504
CUSTODY_ID = 434266908
BRANCHES = frozenset(("research/buffalo-brg-0-1", "research/buffalo-brg-2-3a",
                      "research/buffalo-brg-3b", "research/buffalo-brg-3c",
                      "research/buffalo-brg-4-terra", "research/buffalo-g1-ws-variants", "research/buffalo-g1-boundary", "research/buffalo-g1-transport", "research/buffalo-g1-evidence", "research/buffalo-g1-broker", "research/buffalo-g1-commercial", "research/buffalo-g1-exclusive", "research/buffalo-g1-live-host"))
BRG_PATH = ".github/workflows/buffalo-brg.yml"
CUSTODY_PATH = ".github/workflows/buffalo-custody.yml"
FIXED = json.loads((custody.ROOT / "migration-receipt.json").read_text(encoding="utf-8"))
MAX_ZIP = 8 * 1024 * 1024
MAX_EXPANDED = 32 * 1024 * 1024
MAX_PAGES = 10
REPORT_MEMBERS = frozenset(("brg-report.json", "brg-quick.json", "brg-deep.json",
                            "brg-missing.json", "brg-tampered.json"))
RECEIPT_MEMBERS = frozenset(("custody-publish.jsonl", "custody-restore.jsonl", "brg-r2-deep.json"))


def canonical(obj):
    return (json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode()


def api(suffix):
    p = subprocess.run(["gh", "api", "repos/" + custody.REPO + "/" + suffix],
                       capture_output=True, check=False, timeout=90)
    if p.returncode:
        raise custody.CustodyError("GITHUB_METADATA")
    return json.loads(p.stdout)


def pages(suffix, field, params):
    out = []
    for page in range(1, MAX_PAGES + 1):
        data = api(suffix + "?" + urlencode(dict(params, per_page=100, page=page)))
        items = data[field]
        if not isinstance(items, list) or len(items) > 100:
            raise custody.CustodyError("PAGINATION_SHAPE")
        out.extend(items)
        if len(items) < 100:
            if data.get("total_count", len(out)) > len(out):
                raise custody.CustodyError("PAGINATION_INCOMPLETE")
            return out
    raise custody.CustodyError("PAGINATION_LIMIT")


def trusted_run(run, fixed=False):
    same = (run.get("repository", {}).get("id") == REPO_ID and
            run.get("head_repository", {}).get("id") == REPO_ID and
            run.get("status") == "completed" and
            custody.HEAD.fullmatch(run.get("head_sha", "")))
    if fixed:
        return bool(same and run.get("id") == FIXED["run_id"] and run.get("workflow_id") == CUSTODY_ID and
                    run.get("path") == CUSTODY_PATH and run.get("event") == "push" and
                    run.get("head_branch") == "research/buffalo-custody" and
                    run.get("head_sha") == FIXED["migration_head"])
    return bool(same and run.get("workflow_id") == BRG_ID and run.get("path") == BRG_PATH and
                run.get("event") == "pull_request" and run.get("head_branch") in BRANCHES)


def row_from(run, artifact, fixed=False):
    if not trusted_run(run, fixed):
        raise custody.CustodyError("RUN_NOT_APPROVED")
    expected_name = FIXED["archive"]["name"] if fixed else "buffalo-brg-report"
    aw = artifact.get("workflow_run", {})
    digest = artifact.get("digest", "")
    if (artifact.get("name") != expected_name or artifact.get("expired") is not False or
        not digest.startswith("sha256:") or not custody.HEX.fullmatch(digest[7:]) or
        aw.get("id") != run["id"] or aw.get("repository_id") != REPO_ID or
        aw.get("head_repository_id") != REPO_ID or aw.get("head_sha") != run["head_sha"] or
        aw.get("head_branch") != run["head_branch"] or
        type(artifact.get("size_in_bytes")) is not int or not 0 < artifact["size_in_bytes"] <= MAX_ZIP):
        raise custody.CustodyError("ARTIFACT_METADATA")
    if fixed and (artifact["id"], digest[7:], artifact["size_in_bytes"]) != (
        FIXED["archive"]["artifact_id"], FIXED["archive"]["sha256"], FIXED["archive"]["size_bytes"]):
        raise custody.CustodyError("MIGRATION_RECEIPT_PIN")
    r = {"file": f"report-{artifact['id']}.zip", "artifact_id": artifact["id"],
         "run_id": run["id"], "head_sha": run["head_sha"], "sha256": digest[7:],
         "size_bytes": artifact["size_in_bytes"], "key": "sha256/" + digest[7:] + ".zip",
         "kind": "custody_receipt" if fixed else "brg_report", "artifact_name": expected_name,
         "workflow_id": run["workflow_id"], "workflow_path": run["path"],
         "head_branch": run["head_branch"], "event": run["event"], "repository_id": REPO_ID,
         "artifact_created_at": artifact["created_at"]}
    validate_row(r)
    return r


def validate_row(r):
    custody.validate({"schema_version": 1, "repository": custody.REPO, "bucket": custody.BUCKET,
                      "account_id": custody.ACCOUNT, "artifacts": [r]})
    if r["repository_id"] != REPO_ID or r["file"] != f"report-{r['artifact_id']}.zip":
        raise custody.CustodyError("ROW_SCOPE")
    if r["kind"] == "custody_receipt":
        if (r["artifact_id"], r["run_id"], r["head_sha"], r["sha256"], r["size_bytes"],
            r["workflow_id"], r["workflow_path"], r["head_branch"], r["event"], r["artifact_name"]) != (
            FIXED["archive"]["artifact_id"], FIXED["run_id"], FIXED["migration_head"],
            FIXED["archive"]["sha256"], FIXED["archive"]["size_bytes"], CUSTODY_ID,
            CUSTODY_PATH, "research/buffalo-custody", "push", FIXED["archive"]["name"]):
            raise custody.CustodyError("RECEIPT_SCOPE")
    elif (r["kind"] != "brg_report" or r["workflow_id"] != BRG_ID or r["workflow_path"] != BRG_PATH or
          r["head_branch"] not in BRANCHES or r["event"] != "pull_request" or
          r["artifact_name"] != "buffalo-brg-report"):
        raise custody.CustodyError("BRG_SCOPE")
    if not isinstance(r["artifact_created_at"], str) or not r["artifact_created_at"]:
        raise custody.CustodyError("CREATED_AT")


def validate_zip(r, path):
    custody.verify(path, r)
    allowed = RECEIPT_MEMBERS if r["kind"] == "custody_receipt" else REPORT_MEMBERS
    with zipfile.ZipFile(path) as z:
        entries = z.infolist()
        names = [x.filename for x in entries]
        if (not names or len(names) != len(set(names)) or not set(names) <= allowed or
            any(x.is_dir() or x.flag_bits & 1 for x in entries) or
            sum(x.file_size for x in entries) > MAX_EXPANDED):
            raise custody.CustodyError("REPORT_ZIP_MEMBERS")
        if r["kind"] == "custody_receipt" and set(names) != allowed:
            raise custody.CustodyError("RECEIPT_ZIP_MEMBERS")
        # No extraction or code execution. Check CRC and parse known JSON shapes.
        for name in names:
            raw = z.read(name)
            docs = [json.loads(line) for line in raw.splitlines()] if name.endswith(".jsonl") else [json.loads(raw)]
            if not docs or any(not isinstance(doc, dict) for doc in docs):
                raise custody.CustodyError("REPORT_JSON_SHAPE")


def discover():
    since = (datetime.now(timezone.utc) - timedelta(days=28)).strftime("%Y-%m-%dT%H:%M:%SZ")
    runs = pages(f"actions/workflows/{BRG_ID}/runs", "workflow_runs",
                 {"status":"completed", "created":">=" + since})
    chosen = [r for r in runs if trusted_run(r)]
    rows, gaps = [], []
    for run in chosen:
        artifacts = pages(f"actions/runs/{run['id']}/artifacts", "artifacts", {})
        matched = [a for a in artifacts if a["name"] == "buffalo-brg-report"]
        if not matched:
            gaps.append({"run_id": run["id"], "head_sha":run["head_sha"], "conclusion":run["conclusion"],
                         "reason":"NO_REPORT_ARTIFACT"})
            continue
        for a in matched:
            rows.append(row_from(run, a))
            print(json.dumps({"action":"discover","run_id":run["id"],"artifact_id":a["id"],
                              "conclusion_observed":run["conclusion"]}), flush=True)
    # The fixed migration receipt is already pinned and retained in R2.
    # Never depend on its expiring GitHub source in routine reconciliation.
    if len({r["artifact_id"] for r in rows}) != len(rows):
        raise custody.CustodyError("DUPLICATE_ARTIFACT_ID")
    return sorted(rows, key=lambda r:r["artifact_id"]), gaps


def stage(directory):
    directory = custody.output_dir(directory)
    if any(directory.iterdir()):
        raise custody.CustodyError("STAGE_NOT_EMPTY")
    rows, gaps = discover()
    if rows:
        custody.stage(rows, directory)
    for row in rows:
        validate_zip(row, directory / row["file"])
    (directory / "batch.json").write_bytes(canonical({"schema_version":1,"rows":rows,"gaps":gaps}))
    print(json.dumps({"operation":"reconcile_stage","status":"PASS" if not gaps else "GAPS",
                      "count":len(rows),"gaps":gaps}), flush=True)


def index_record(row):
    # Stable artifact identity, not mutable run conclusion or attempt metadata.
    return {"schema_version":1,"repository":custody.REPO,"bucket":custody.BUCKET,
            "artifact":{k:v for k,v in row.items() if k != "file"}}


def publish_index(row, directory, store):
    payload = canonical(index_record(row))
    digest = hashlib.sha256(payload).hexdigest()
    filename = f"index-{row['artifact_id']}.json"
    src = directory / filename
    src.write_bytes(payload)
    index = dict(row, file=filename, key=f"sha256/index/artifacts/{row['artifact_id']}.json",
                 sha256=digest, size_bytes=len(payload), content_type="application/json")
    created = store.put_new(index, src)
    back = directory / ("readback-" + filename)
    store.get(index, back)
    custody.verify(back, index)
    custody.emit(index, "index", "CREATED_VERIFIED" if created else "EXISTING_OR_AMBIGUOUS_PUT_VERIFIED")


def fixed_row():
    a = FIXED["archive"]
    r = {"file": f"report-{a['artifact_id']}.zip", "artifact_id": a["artifact_id"],
         "run_id": FIXED["run_id"], "head_sha": FIXED["migration_head"], "sha256": a["sha256"],
         "size_bytes": a["size_bytes"], "key": a["key"], "kind": "custody_receipt",
         "artifact_name": a["name"], "workflow_id": CUSTODY_ID, "workflow_path": CUSTODY_PATH,
         "head_branch": "research/buffalo-custody", "event": "push", "repository_id": REPO_ID,
         "artifact_created_at": a["artifact_created_at"]}
    validate_row(r)
    return r


def verify_fixed_receipt(directory, store):
    r = fixed_row()
    p = directory / r["file"]
    store.get(r, p)
    validate_zip(r, p)
    a = FIXED["archive"]
    index = dict(r, file=f"index-{r['artifact_id']}.json", key=a["index_key"],
                 sha256=a["index_sha256"], size_bytes=a["index_size_bytes"])
    back = directory / index["file"]
    store.get(index, back)
    custody.verify(back, index)
    if back.read_bytes() != canonical(index_record(r)):
        raise custody.CustodyError("FIXED_INDEX_IDENTITY")
    custody.emit(r, "fixed_receipt_restore", "VERIFIED")
    custody.emit(index, "fixed_index_restore", "VERIFIED")


def publish(directory, store):
    directory = Path(directory)
    batch = json.loads((directory / "batch.json").read_text(encoding="utf-8"))
    rows, gaps = batch["rows"], batch["gaps"]
    if (batch["schema_version"] != 1 or not isinstance(rows, list) or not isinstance(gaps, list) or
        len({r["artifact_id"] for r in rows}) != len(rows) or
        any(r["kind"] != "brg_report" for r in rows)):
        raise custody.CustodyError("BATCH_INVALID")
    # Validate all inputs before any write. Same ZIP digest may appear under
    # different GitHub artifact IDs, so validate one row at a time.
    for r in rows:
        validate_row(r)
        validate_zip(r, directory / r["file"])
    with tempfile.TemporaryDirectory(prefix="custody-index-") as tmp:
        verify_fixed_receipt(Path(tmp), store)
        for r in rows:
            custody.publish([r], directory, store)
            publish_index(r, Path(tmp), store)
    print(json.dumps({"operation":"reconcile_publish","status":"PASS" if not gaps else "GAPS",
                      "zip_verified":len(rows),"index_verified":len(rows),"fixed_receipt_verified":True,"gaps":gaps}), flush=True)
    return 0 if not gaps else 1


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("operation",choices=("stage","publish"))
    p.add_argument("--directory",required=True,type=Path)
    a=p.parse_args()
    try:
        if a.operation == "stage":
            stage(a.directory)
            return 0
        return publish(a.directory,custody.R2())
    except (custody.CustodyError, OSError, ValueError, TypeError, KeyError,
            AttributeError, zipfile.BadZipFile, subprocess.SubprocessError) as e:
        print(json.dumps({"operation":a.operation,"status":"BLOCKED",
                          "reason":str(e) if isinstance(e,custody.CustodyError) else type(e).__name__}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
