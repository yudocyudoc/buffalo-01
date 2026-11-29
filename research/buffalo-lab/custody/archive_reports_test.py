import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import archive_reports as a
import custody
from custody_test import MemoryR2


def example():
    run = dict(id=123, repository={"id":a.REPO_ID}, head_repository={"id":a.REPO_ID},
               head_sha="a"*40, status="completed", workflow_id=a.BRG_ID, path=a.BRG_PATH,
               event="pull_request", head_branch="research/buffalo-brg-3c", conclusion="failure")
    f = io.BytesIO()
    with zipfile.ZipFile(f,"w") as z:
        z.writestr("brg-deep.json",'{"status":"NOT_PASSED"}')
    body=f.getvalue()
    artifact=dict(id=99,name="buffalo-brg-report",expired=False,
                  digest="sha256:"+hashlib.sha256(body).hexdigest(),size_in_bytes=len(body),
                  created_at="2026-11-29T00:00:00Z", workflow_run=dict(id=123,repository_id=a.REPO_ID,
                  head_repository_id=a.REPO_ID,head_sha=run["head_sha"],head_branch=run["head_branch"]))
    return run,artifact,body


class ReconcileTests(unittest.TestCase):
    def test_failed_run_is_eligible_and_index_is_stable(self):
        run,artifact,body=example()
        r=a.row_from(run,artifact)
        run["conclusion"]="success"
        run["run_attempt"]=2
        self.assertEqual(r,a.row_from(run,artifact))
        self.assertEqual(a.index_record(r)["artifact"]["sha256"],hashlib.sha256(body).hexdigest())

    def test_reject_fork_unapproved_branch_and_wrong_workflow(self):
        run,artifact,_=example()
        for changes in ({"head_repository":{"id":1}},{"head_branch":"other"},
                        {"workflow_id":1},{"event":"push"},{"path":"other.yml"}):
            with self.assertRaises(custody.CustodyError):
                a.row_from(dict(run,**changes),artifact)

    def test_reject_bad_artifact_identity_and_expiry(self):
        run,artifact,_=example()
        for changes in ({"expired":True},{"digest":"sha256:bad"},{"name":"raw-provider-output"},
                        {"size_in_bytes":a.MAX_ZIP+1},{"workflow_run":{}}):
            with self.assertRaises(custody.CustodyError):
                a.row_from(run,dict(artifact,**changes))

    def test_zip_allowlist_and_exact_bytes(self):
        run,artifact,body=example()
        r=a.row_from(run,artifact)
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/r["file"];p.write_bytes(body);a.validate_zip(r,p)
            for name in ("../brg-deep.json","provider-response.json"):
                f=io.BytesIO()
                with zipfile.ZipFile(f,"w") as z:z.writestr(name,'{}')
                b=f.getvalue();p.write_bytes(b)
                r2=dict(r,size_bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
                with self.assertRaisesRegex(custody.CustodyError,"REPORT_ZIP_MEMBERS"):
                    a.validate_zip(r2,p)

    def test_index_write_idempotent_and_corrupt_index_rejected(self):
        run,artifact,_=example();r=a.row_from(run,artifact);store=MemoryR2()
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp);a.publish_index(r,p,store);a.publish_index(r,p,store)
            key=f"sha256/index/artifacts/{r['artifact_id']}.json"
            self.assertEqual(store.objects[key],a.canonical(a.index_record(r)))
            store.objects[key]=b"wrong"
            with self.assertRaises(custody.CustodyError):
                a.publish_index(r,p,store)
            self.assertEqual(store.objects[key],b"wrong")

    def test_pagination_fail_closed(self):
        with patch.object(a,"api",return_value={"workflow_runs":[],"total_count":1}):
            with self.assertRaisesRegex(custody.CustodyError,"PAGINATION_INCOMPLETE"):
                a.pages("actions/workflows/x/runs","workflow_runs",{})
        with patch.object(a,"api",return_value={"workflow_runs":[{}],"total_count":1}):
            self.assertEqual(a.pages("x","workflow_runs",{}),[{}])

    def test_fixed_receipt_cannot_be_substituted(self):
        run,artifact,_=example()
        with self.assertRaises(custody.CustodyError):a.row_from(run,artifact,fixed=True)

    def test_unapproved_row_cannot_publish(self):
        run,artifact,_=example();r=a.row_from(run,artifact);store=MemoryR2()
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp);(p/"batch.json").write_text(json.dumps({"schema_version":1,"rows":[dict(r,head_branch="bad")],"gaps":[]}))
            with self.assertRaises(custody.CustodyError):a.publish(p,store)
            self.assertEqual(store.calls,[])

    def test_no_recent_runs_is_valid_empty_selection(self):
        with patch.object(a,"pages",return_value=[]),patch.object(a,"api") as api:
            self.assertEqual(a.discover(),([],[]))
            api.assert_not_called()

    def test_empty_reconcile_requires_fixed_receipt_readback(self):
        store=MemoryR2()
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp);(p/"batch.json").write_text(json.dumps({"schema_version":1,"rows":[],"gaps":[]}))
            with self.assertRaises(custody.CustodyError):a.publish(p,store)
            self.assertTrue(all(c[0]=="GET" for c in store.calls))
            with patch.object(a,"verify_fixed_receipt") as check:
                self.assertEqual(a.publish(p,store),0)
                check.assert_called_once()

    def test_fixed_index_pin_matches_canonical_identity(self):
        r=a.fixed_row();b=a.canonical(a.index_record(r))
        self.assertEqual(len(b),a.FIXED["archive"]["index_size_bytes"])
        self.assertEqual(hashlib.sha256(b).hexdigest(),a.FIXED["archive"]["index_sha256"])


if __name__=="__main__":unittest.main()
