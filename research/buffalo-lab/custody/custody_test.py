import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import subprocess
import custody


class MemoryR2:
    def __init__(self):
        self.objects = {}
        self.calls = []
        self.corrupt = False
        self.fail_get = False

    def put_new(self, row, source):
        self.calls.append(("PUT", row["key"]))
        if row["key"] in self.objects:
            return False
        self.objects[row["key"]] = source.read_bytes()
        return True

    def get(self, row, dest):
        self.calls.append(("GET", row["key"]))
        if self.fail_get or row["key"] not in self.objects:
            raise custody.CustodyError("R2_GET")
        b = self.objects[row["key"]]
        dest.write_bytes(bytes([b[0] ^ 1]) + b[1:] if self.corrupt else b)


class CustodyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.rows = []
        self.input = self.dir / "input"
        self.input.mkdir()
        for i, b in enumerate((b"PK\x00frozen", b"PK\x00failure"), 1):
            digest = hashlib.sha256(b).hexdigest()
            r = dict(file=f"case{i}.zip", artifact_id=i, run_id=i, head_sha="a"*40,
                     size_bytes=len(b), sha256=digest, key=f"sha256/{digest}.zip",
                     kind="frozen" if i == 1 else "brg_report")
            self.rows.append(r)
            (self.input / r["file"]).write_bytes(b)
        self.store = MemoryR2()

    def test_manifest_pins_match_brg_and_history(self):
        m = json.loads((custody.ROOT / "manifest.json").read_text())
        rows = custody.validate(m)
        pins = json.loads((custody.ROOT.parent / "brg" / "artifacts.json").read_text())
        self.assertEqual([(r["file"], r["artifact_id"], r["sha256"]) for r in rows if r["kind"] == "frozen"],
                         [(r["file"], r["artifact_id"], r["sha256"]) for r in pins])
        self.assertEqual(len(rows), 15)
        self.assertEqual(sum(r["size_bytes"] for r in rows), 3445335)
        self.assertTrue(any(r.get("disposition") == "CI_FAILED_ORACLE" for r in rows))

    def test_manifest_rejects_empty_duplicate_wrong_scope_and_traversal(self):
        m = dict(schema_version=1, repository=custody.REPO, bucket=custody.BUCKET,
                 account_id=custody.ACCOUNT, artifacts=self.rows)
        self.assertEqual(custody.validate(m), self.rows)
        for changed in (dict(m, artifacts=[]), dict(m, bucket="wrong"),
                        dict(m, artifacts=[self.rows[0], self.rows[0]]),
                        dict(m, artifacts=[dict(self.rows[0], file="../bad.zip")]),
                        dict(m, artifacts=[dict(self.rows[0], key="outside.zip")])):
            with self.assertRaises(custody.CustodyError):
                custody.validate(changed)

    def test_stage_local_uses_exact_bytes(self):
        source = self.dir / "source"
        source.mkdir()
        for r in self.rows:
            (source / f"github-actions-artifact-{r['artifact_id']}.zip").write_bytes((self.input / r["file"]).read_bytes())
        output = self.dir / "stage"
        custody.stage(self.rows, output, source)
        for r in self.rows:
            self.assertEqual(custody.verify(output / r["file"], r), r["sha256"])

    def test_publish_restore_roundtrip_and_idempotence(self):
        custody.publish(self.rows, self.input, self.store)
        original = dict(self.store.objects)
        custody.publish(self.rows, self.input, self.store)
        self.assertEqual(self.store.objects, original)
        output = self.dir / "restore"
        custody.restore(self.rows, output, self.store)
        for r in self.rows:
            self.assertEqual((output / r["file"]).read_bytes(), (self.input / r["file"]).read_bytes())
        old = len(self.store.calls)
        custody.restore(self.rows, output, self.store)
        self.assertEqual(len(self.store.calls) - old, len(self.rows))

    def test_preflight_bad_second_source_prevents_every_put(self):
        p = self.input / self.rows[1]["file"]
        p.write_bytes(b"!" * self.rows[1]["size_bytes"])
        with self.assertRaisesRegex(custody.CustodyError, "SHA256"):
            custody.publish(self.rows, self.input, self.store)
        self.assertEqual(self.store.calls, [])

    def test_existing_wrong_object_is_not_overwritten(self):
        r = self.rows[0]
        self.store.objects[r["key"]] = b"!" * r["size_bytes"]
        with self.assertRaisesRegex(custody.CustodyError, "SHA256"):
            custody.publish(self.rows, self.input, self.store)
        self.assertEqual(self.store.objects[r["key"]], b"!" * r["size_bytes"])

    def test_missing_and_corrupt_readback_block_publish(self):
        self.store.fail_get = True
        with self.assertRaises(custody.CustodyError):
            custody.publish(self.rows, self.input, self.store)
        self.store.fail_get = False
        self.store.corrupt = True
        with self.assertRaisesRegex(custody.CustodyError, "SHA256"):
            custody.publish(self.rows, self.input, self.store)

    def test_restore_bad_second_leaves_no_new_output(self):
        custody.publish(self.rows, self.input, self.store)
        del self.store.objects[self.rows[1]["key"]]
        out = self.dir / "restore"
        with self.assertRaises(custody.CustodyError):
            custody.restore(self.rows, out, self.store)
        self.assertFalse(out.exists())

    def test_existing_bad_local_output_is_not_overwritten(self):
        custody.publish(self.rows, self.input, self.store)
        out = self.dir / "restore"
        out.mkdir()
        p = out / self.rows[0]["file"]
        p.write_bytes(b"wrong")
        with self.assertRaises(custody.CustodyError):
            custody.restore(self.rows, out, self.store)
        self.assertEqual(p.read_bytes(), b"wrong")

    def test_aws_command_is_conditional_and_no_inherited_credentials(self):
        with patch.dict(os.environ, {"AWS_ACCESS_KEY_ID":"fake","AWS_SECRET_ACCESS_KEY":"fake",
                                     "GH_TOKEN":"not-for-aws","AWS_ENDPOINT_URL":"https://wrong.invalid"}, clear=True):
            store = custody.R2()
            with patch("custody.subprocess.run", return_value=subprocess.CompletedProcess([], 0)) as call:
                self.assertTrue(store.put_new(self.rows[0], self.input / self.rows[0]["file"]))
                argv = call.call_args.args[0]
                self.assertIn("--if-none-match", argv)
                self.assertEqual(argv[argv.index("--if-none-match")+1], "*")
                self.assertIn(custody.ENDPOINT, argv)
                self.assertNotIn("GH_TOKEN", call.call_args.kwargs["env"])
                self.assertNotIn("AWS_ENDPOINT_URL", call.call_args.kwargs["env"])

    def test_missing_credentials_blocks(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(custody.CustodyError, "CREDENTIALS_MISSING"):
            custody.R2()

    def rest(self):
        with patch.dict(os.environ, {"CLOUDFLARE_API_TOKEN":"fake"}, clear=True):
            return custody.RestR2()

    def test_rest_requires_exact_enabled_lock_before_put(self):
        store = self.rest()
        r = self.rows[0]
        lock = {"success":True,"result":{"rules":[{"id":"buffalo-content-addressed-retention",
                    "enabled":True,"prefix":"sha256/","condition":{"type":"Indefinite"}}]}}
        with patch.object(store, "request", side_effect=[(404,b""),(200,json.dumps(lock).encode()),(200,b'{"success":true}')]) as call:
            self.assertTrue(store.put_new(r,self.input/r["file"]))
            self.assertEqual([c.args[0] for c in call.call_args_list],["GET","GET","PUT"])
            self.assertEqual(call.call_args.args[2],(self.input/r["file"]).read_bytes())
        lock["result"]["rules"][0]["enabled"] = False
        with patch.object(store,"request",side_effect=[(404,b""),(200,json.dumps(lock).encode())]) as call:
            with self.assertRaisesRegex(custody.CustodyError,"LOCK_NOT_CONFIRMED"):
                store.put_new(r,self.input/r["file"])
            self.assertEqual(call.call_count,2)

    def test_rest_existing_wrong_and_denied_get_never_put(self):
        store = self.rest()
        r = self.rows[0]
        for status, body in [(200,b"wrong"),(403,b"")]:
            with patch.object(store,"request",return_value=(status,body)) as call:
                with self.assertRaises(custody.CustodyError):
                    store.put_new(r,self.input/r["file"])
                self.assertEqual(call.call_count,1)
        with patch.object(store,"request",return_value=(200,(self.input/r["file"]).read_bytes())) as call:
            self.assertFalse(store.put_new(r,self.input/r["file"]))
            self.assertEqual(call.call_count,1)

    def test_rest_denied_lock_never_put(self):
        store = self.rest()
        with patch.object(store,"request",side_effect=[(404,b""),(403,b"")]) as call:
            with self.assertRaisesRegex(custody.CustodyError,"CF_LOCK_HTTP_403"):
                store.put_new(self.rows[0],self.input/self.rows[0]["file"])
            self.assertEqual(call.call_count,2)

    def test_rest_missing_credentials(self):
        with patch.dict(os.environ,{},clear=True), self.assertRaisesRegex(custody.CustodyError,"CF_TOKEN_MISSING"):
            custody.RestR2()


if __name__ == "__main__":
    unittest.main()
