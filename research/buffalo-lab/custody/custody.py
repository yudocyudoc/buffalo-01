"""Byte-preserving custody of pinned GitHub Actions ZIPs. No simulator or provider."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parent
BUCKET = "buffalo-research-custody"
REPO = "yudocyudoc/buffalo-01"
ACCOUNT = "e0cb52526a69c0f48f001901a5b9a640"
ENDPOINT = f"https://{ACCOUNT}.r2.cloudflarestorage.com"
HEX = re.compile(r"[a-f0-9]{64}")
HEAD = re.compile(r"[a-f0-9]{40}")
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\.zip")


class CustodyError(Exception):
    pass


def validate(m):
    if (m.get("schema_version"), m.get("repository"), m.get("bucket"), m.get("account_id")) != (1, REPO, BUCKET, ACCOUNT):
        raise CustodyError("MANIFEST_SCOPE")
    rows = m.get("artifacts")
    if not isinstance(rows, list) or not rows:
        raise CustodyError("EMPTY_MANIFEST")
    for r in rows:
        if not isinstance(r, dict) or not NAME.fullmatch(r.get("file", "")) or not HEX.fullmatch(r.get("sha256", "")) or not HEAD.fullmatch(r.get("head_sha", "")):
            raise CustodyError("MANIFEST_IDENTITY")
        if r.get("key") != "sha256/" + r["sha256"] + ".zip":
            raise CustodyError("MANIFEST_KEY")
        if any(type(r.get(k)) is not int or r[k] <= 0 for k in ("artifact_id", "run_id", "size_bytes")):
            raise CustodyError("MANIFEST_NUMERIC")
        if r.get("kind") not in ("frozen", "brg_report", "custody_receipt", "controlled_ws", "evidence_audit"):
            raise CustodyError("MANIFEST_KIND")
    for field in ("file", "artifact_id", "key"):
        if len({r[field] for r in rows}) != len(rows):
            raise CustodyError("MANIFEST_DUPLICATE_" + field)
    return rows


def read_manifest(path):
    return validate(json.loads(Path(path).read_text(encoding="utf-8")))


def verify(path, row):
    path = Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size != row["size_bytes"]:
        raise CustodyError("SIZE_OR_FILE:" + row["file"])
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if digest != row["sha256"]:
        raise CustodyError("SHA256:" + row["file"])
    return digest


def emit(row, action, status):
    print(json.dumps({"action": action, "status": status, "artifact_id": row["artifact_id"],
                      "head_sha": row["head_sha"], "run_id": row["run_id"], "key": row["key"],
                      "sha256": row["sha256"], "size_bytes": row["size_bytes"]}), flush=True)


def gh_download(row, dest):
    with dest.open("xb") as f:
        p = subprocess.run(["gh", "api", f"repos/{REPO}/actions/artifacts/{row['artifact_id']}/zip"],
                           stdout=f, stderr=subprocess.PIPE, timeout=180, check=False)
    if p.returncode:
        raise CustodyError("GITHUB_DOWNLOAD:" + row["file"])


class R2:
    """AWS CLI v2, single PUT, conditional creation, independent GET.
    No environment credentials are read by offline BRG. No delete API exists here.
    """
    def __init__(self):
        if not os.environ.get("AWS_ACCESS_KEY_ID") or not os.environ.get("AWS_SECRET_ACCESS_KEY"):
            raise CustodyError("R2_CREDENTIALS_MISSING")
        # No profiles, inherited AWS endpoints or configuration-file credentials.
        self.env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "WINDIR", "HOME", "USERPROFILE", "TMP", "TEMP") if k in os.environ}
        self.env.update({k: os.environ[k] for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY")})
        if os.environ.get("AWS_SESSION_TOKEN"):
            self.env["AWS_SESSION_TOKEN"] = os.environ["AWS_SESSION_TOKEN"]
        self.env.update(AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                        AWS_EC2_METADATA_DISABLED="true", AWS_PAGER="", AWS_DEFAULT_REGION="auto",
                        AWS_REQUEST_CHECKSUM_CALCULATION="when_required", AWS_RESPONSE_CHECKSUM_VALIDATION="when_required",
                        AWS_MAX_ATTEMPTS="1")

    def call(self, *args):
        return subprocess.run(["aws", "--endpoint-url", ENDPOINT, "--region", "auto", "--no-cli-pager",
                               "s3api", *args], env=self.env, capture_output=True, timeout=180, check=False)

    def put_new(self, row, source):
        # R2 evaluates If-None-Match atomically; never use unconditional PUT.
        p = self.call("put-object", "--bucket", BUCKET, "--key", row["key"],
                      "--body", str(source), "--content-type", row.get("content_type", "application/zip"), "--if-none-match", "*")
        return p.returncode == 0

    def get(self, row, dest):
        if self.call("get-object", "--bucket", BUCKET, "--key", row["key"], str(dest)).returncode:
            raise CustodyError("R2_GET:" + row["file"])


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class RestR2:
    """One-time migration using existing Cloudflare bearer token.
    The REST PUT has no documented conditional-write guarantee; rely on
    the pre-existing indefinite bucket lock, checked before each new PUT.
    Never modify the lock, delete objects or follow redirects.
    """
    def __init__(self):
        self.token = os.environ.get("CLOUDFLARE_API_TOKEN")
        if not self.token:
            raise CustodyError("CF_TOKEN_MISSING")
        self.base = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/r2/buckets/{BUCKET}"
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def request(self, method, suffix, data=None):
        req = urllib.request.Request(self.base + suffix, data=data, method=method,
            headers={"Authorization": "Bearer " + self.token,
                     "Content-Type": "application/octet-stream" if data is not None else "application/json"})
        try:
            with self.opener.open(req, timeout=120) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, b""
        except (OSError, urllib.error.URLError):
            raise CustodyError("CF_TRANSPORT")

    def lock_check(self):
        status, body = self.request("GET", "/lock")
        if status != 200:
            raise CustodyError(f"CF_LOCK_HTTP_{status}")
        doc = json.loads(body)
        rules = doc.get("result", {}).get("rules", [])
        if doc.get("success") is not True or not any(
            r.get("id") == "buffalo-content-addressed-retention" and
            r.get("enabled") is True and r.get("prefix") == "sha256/" and
            r.get("condition", {}).get("type") == "Indefinite" for r in rules
        ):
            raise CustodyError("CF_LOCK_NOT_CONFIRMED")

    def object_path(self, row):
        if not HEX.fullmatch(row["sha256"]) or row["key"] != "sha256/" + row["sha256"] + ".zip":
            raise CustodyError("MANIFEST_KEY")
        return "/objects/" + row["key"]

    def put_new(self, row, source):
        suffix = self.object_path(row)
        status, body = self.request("GET", suffix)
        if status == 200:
            if len(body) != row["size_bytes"] or hashlib.sha256(body).hexdigest() != row["sha256"]:
                raise CustodyError("CF_EXISTING_WRONG_BYTES:" + row["file"])
            return False
        if status != 404:
            raise CustodyError(f"CF_OBJECT_GET_HTTP_{status}")
        verify(source, row)
        self.lock_check()
        status, body = self.request("PUT", suffix, source.read_bytes())
        if status == 200:
            if json.loads(body).get("success") is not True:
                raise CustodyError("CF_PUT_ENVELOPE")
            return True
        # Even after ambiguous rejection, caller verifies remote bytes.
        print(json.dumps({"action":"rest_put","status":status,"artifact_id":row["artifact_id"]}), flush=True)
        return False

    def get(self, row, dest):
        status, body = self.request("GET", self.object_path(row))
        if status != 200:
            raise CustodyError(f"CF_OBJECT_GET_HTTP_{status}")
        dest.write_bytes(body)


def output_dir(path):
    path = Path(path)
    path.mkdir(parents=True, exist_ok=True)
    if path.is_symlink() or not path.is_dir():
        raise CustodyError("UNSAFE_OUTPUT")
    return path.resolve()


def materialize(rows, output, acquire, action):
    """Verify every file before exposing new files. Existing files are verified
    and never overwritten. Hard-link commit is no-clobber on the same FS.
    """
    output = output_dir(output)
    with tempfile.TemporaryDirectory(prefix=".custody-", dir=output) as scratch:
        scratch = Path(scratch)
        pending = []
        for r in rows:
            final = output / r["file"]
            if final.exists() or final.is_symlink():
                verify(final, r)
                continue
            temp = scratch / r["file"]
            acquire(r, temp)
            verify(temp, r)
            pending.append((temp, final, r))
        for temp, final, r in pending:
            try:
                os.link(temp, final)
            except FileExistsError:
                verify(final, r)
        for r in rows:
            verify(output / r["file"], r)
            emit(r, action, "VERIFIED")


def stage(rows, output, local=None):
    if local is None:
        return materialize(rows, output, gh_download, "stage")
    local = Path(local)
    def copy(row, dest):
        source = local / f"github-actions-artifact-{row['artifact_id']}.zip"
        verify(source, row)
        shutil.copyfile(source, dest)
    materialize(rows, output, copy, "stage")


def publish(rows, source, store):
    source = Path(source)
    # Snapshot the entire batch before network activity; fail closed if one pin is wrong.
    with tempfile.TemporaryDirectory(prefix="custody-publish-") as scratch:
        scratch = Path(scratch)
        for r in rows:
            original = source / r["file"]
            verify(original, r)
            shutil.copyfile(original, scratch / r["file"])
            verify(scratch / r["file"], r)
        for r in rows:
            created = store.put_new(r, scratch / r["file"])
            # A failed/ambiguous PUT is never success by itself. Only exact GET
            # readback can establish that the intended bytes exist remotely.
            dest = scratch / ("readback-" + r["file"])
            store.get(r, dest)
            verify(dest, r)
            emit(r, "publish", "CREATED_VERIFIED" if created else "EXISTING_OR_AMBIGUOUS_PUT_VERIFIED")


def restore(rows, output, store):
    # Always perform remote GET for every pin (even if output already exists).
    with tempfile.TemporaryDirectory(prefix="custody-restore-") as scratch:
        scratch = Path(scratch)
        for r in rows:
            dest = scratch / r["file"]
            store.get(r, dest)
            verify(dest, r)
        materialize(rows, output, lambda r, p: shutil.copyfile(scratch / r["file"], p), "restore")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("stage", "publish", "restore", "verify"))
    parser.add_argument("--manifest", type=Path, default=ROOT / "manifest.json")
    parser.add_argument("--directory", required=True, type=Path)
    parser.add_argument("--local-dir", type=Path)
    parser.add_argument("--frozen-only", action="store_true")
    parser.add_argument("--backend", choices=("s3", "rest"), default="s3")
    args = parser.parse_args()
    try:
        rows = read_manifest(args.manifest)
        if args.frozen_only:
            rows = [r for r in rows if r["kind"] == "frozen"]
            if not rows:
                raise CustodyError("EMPTY_FROZEN_SELECTION")
        if args.local_dir is not None and args.operation != "stage":
            raise CustodyError("LOCAL_DIR_ONLY_FOR_STAGE")
        if args.operation == "stage":
            stage(rows, args.directory, args.local_dir)
        elif args.operation == "publish":
            publish(rows, args.directory, RestR2() if args.backend == "rest" else R2())
        elif args.operation == "restore":
            restore(rows, args.directory, RestR2() if args.backend == "rest" else R2())
        else:
            for r in rows:
                verify(args.directory / r["file"], r)
                emit(r, "verify", "VERIFIED")
        print(json.dumps({"operation": args.operation, "status": "PASS", "count": len(rows)}))
    except (CustodyError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        # Avoid printing raw CLI stderr or secrets; only bounded typed diagnostics.
        reason = str(exc) if isinstance(exc, CustodyError) else type(exc).__name__
        print(json.dumps({"operation": args.operation, "status": "BLOCKED", "reason": reason}))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
