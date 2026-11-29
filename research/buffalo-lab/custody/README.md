# Buffalo Research Custody — initial migration

Scope: exactly 15 original Actions ZIPs: nine frozen BRG inputs and six historical BRG reports (including #112 failed CI and superseded #113 report). Total 3445335 bytes. Manifest records GitHub artifact/run/head, original expiry, SHA-256, size and disposition. Metadata checked against GitHub Actions; historical byte verification independent of this module. Original #115 HEAD `74951bf05bca47e535710425f0df5960632d15b4` is preserved; Terra's REJECT is still outstanding, and a BRG CI PASS is not scientific acceptance.

Cloudflare R2: private `buffalo-research-custody`, Standard, no public domain, no object expiry rule, indefinite lock on `sha256/` while the rule remains enabled. R2 is not a trust anchor by itself: Git-tracked SHA-256 is the expected identity. Content-addressed keys, no delete, exact size and digest on independent GET. S3 uses conditional PUT If-None-Match: *. REST bootstrap checks existing bytes and the indefinite lock before each new PUT; REST conditional PUT is not documented, so the bucket lock is the overwrite protection. A failed PUT followed by matching readback means remote bytes verified, not necessarily that this process created them. A mismatch blocks, including existing objects. Partial remote publication is possible (no multi-object transaction); rerun safely after resolving failures. No content is regenerated, recompressed or replaced. New local outputs use no-clobber links after batch validation.

## S3 migration (authorized)

The existing `CLOUDFLARE_API_TOKEN` REST bootstrap failed with `CF_OBJECT_GET_HTTP_403` in run 46220171219; no objects were written. It is no longer used by CI. The historical migration workflow used only the two dedicated R2 S3 secrets in the `buffalo-custody` environment. It is now retired; routine custody PR CI runs local tests only.

## Enable S3 migration

In Cloudflare R2, create an **Object Read & Write** S3 API token restricted to the specific bucket (not account-wide or Worker deploy token). Keep credentials out of chat, repo, reports and logs. In GitHub repository Settings > Environments, create `buffalo-custody`, restrict deployment branches to exactly `research/buffalo-custody` and require reviewer approval if available. Add environment secrets `BUFFALO_R2_ACCESS_KEY_ID`, `BUFFALO_R2_SECRET_ACCESS_KEY`. The one-time migration uses an explicit commit-message gate instead of relying on a repository variable; do not repeat that message on later commits. No PR job receives credentials. Initial S3 run was skipped because the variable gate did not evaluate true (run 46223407094). User authorized migration explicitly; a one-time exact commit-message push gate on the migration branch replaces the variable for this run only, retaining the buffalo-custody environment. Ordinary pushes and PRs cannot trigger publication. Do not broaden trigger or share secrets with pull_request. For future restore-only operation create a distinct Object Read Only token.

## Local commands

Python 3.12+, authenticated gh CLI, and for S3 AWS CLI v2 supporting --if-none-match. The REST adapter is retained for regression evidence but is not used in CI. Set credentials securely in the process environment, never on the command line. Use a directory **outside the checkout** for ZIPs and reports.

```sh
python -B research/buffalo-lab/custody/custody.py stage --directory /tmp/buffalo-stage
# Or use exact files already downloaded: --local-dir /path/to/downloads
python -B research/buffalo-lab/custody/custody.py publish --directory /tmp/buffalo-stage
python -B research/buffalo-lab/custody/custody.py restore --directory /tmp/buffalo-restored
python -B research/buffalo-lab/custody/custody.py verify --directory /tmp/buffalo-restored
```

Restore just nine BRG inputs with `restore --frozen-only`. The existing runner already accepts an external --artifact-dir. The migration workflow restores independently, then runs existing BRG Deep in the isolated Linux namespace with empty environment (no R2/GH/provider credentials). Normal PR CI still reads GitHub archives as before: do not silently fallback from R2 on corruption or change #115's reviewed baseline. Switching routine CI to R2-only retrieval via trusted credential-bearing workflow and automatic future report registration/preservation is **a subsequent increment**, after verified migration and Terra review. Do not upload arbitrary future raw LLM responses without classification/sensitive-data review.

## Tests and limits

`python -B -m unittest discover -s research/buffalo-lab/custody -p 'custody_test.py' -v`. Fake in-memory object storage exercises success, idempotence, corrupt remote, missing remote, corrupt local, bad manifest and exact conditional AWS argv. These are not proof of actual S3 behavior or authenticated access. GitHub stage/verify runs without R2 credentials. R2 publication, readback, and R2-backed offline Deep must complete with real credentials before custody status becomes VERIFIED. A skipped migration is not a successful transfer. No real inference, simulation, deployment, merge or Terra fixes in this increment. Original ZIPs expire in Dec 2026 unless preserved. The manifest is a data inventory, not proof of transfer.

References: https://developers.cloudflare.com/r2/api/s3/conditional-operations/ and https://developers.cloudflare.com/r2/api/tokens/

## Migration closed; trusted report reconciliation

Run 46223778480 / job 141224180603 successfully published and restored all 15 originals. The exact receipt ZIP (artifact 15294429212, SHA-256 pinned in migration-receipt.json) contains both operation ledgers and BRG Deep 12 PASS / 10 KILLED; independent Cloudflare REST readback verified all 15 hashes. This does not change Terra's REJECT or #115.

The new `buffalo-custody-reconcile.yml` runs on trusted pushes to `research/buffalo-custody` (PRs only run tests). It discovers completed BRG runs in a 28-day lookback, on the explicit same-repository branch allowlist in archive_reports.py, including failed runs. Extend the allowlist explicitly when a new BRG research branch is approved for report custody. The one pinned migration receipt was preserved in run 46224404542. Subsequent reconciliations restore and verify its ZIP and exact index directly from R2, without requiring that GitHub artifact. It downloads original GitHub ZIPs, verifies GitHub artifact SHA/size/run/HEAD/repository, bounded allowed ZIP member names and JSON-object shape; never executes/extracts report files or checks out producing PR code. No raw model output or arbitrary artifacts. This is scope control, not DLP or scientific validation.

For every accepted artifact, archive bytes go to `sha256/<digest>.zip` and a stable canonical JSON source index to `sha256/index/artifacts/<artifact_id>.json`. Both use conditional create and exact readback; no overwrite or delete. Index does not claim an immutable run conclusion or attempt (GitHub reruns can change these); observed conclusions are emitted separately. Same ZIP bytes can be referenced by more than one index. A completed approved run without the named artifact is a visible gap: existing reports are still archived, then CI fails with GAPS. Missing/expired/damaged sources or metadata mismatches block stage. Reconciler audit artifacts are not recursively archived. Initial frozen input manifest remains unchanged.

**Activation limits:** this is automatic on pushes to the protected custody branch, not a repository-wide background daemon. Reconcile before the 28-day lookback elapses. Zero recent approved reports is a legitimate no-op only after the pinned receipt and index are independently verified from R2. A workflow_run/scheduled trigger must reside on the default branch and its privileged job would require explicit environment authorization for that trusted ref; do not merge or widen branch access just to enable it. After Terra and stack review, install a trusted default-branch workflow with separate read-only restore credentials and this report allowlist; never move R2 write credentials into untrusted PR jobs. Normal BRG PR CI is unchanged. The nine frozen inputs can already be restored from R2 manually; the historical migration job demonstrated R2-backed BRG Deep. No new simulation, commercial inference or production deployment.

Bootstrap retirement: the 15 original ZIPs, one migration receipt ZIP and seven per-artifact indices were verified by reconciliation run 46224404542 (23 unit tests, 7 ZIP/7 index readbacks, zero gaps). The historical bootstrap workflow remains at its exact successful SHA; ordinary custody CI no longer requires expiring original GitHub ZIPs. Routine reconciliation verifies the fixed receipt from R2, not GitHub. The reconciliation job itself is not recursively archived.

BRG.4 second delta: reconcile artifact 15296397293 (run 46226934095, HEAD 9c916bd0b667b76c41058b36cbb98d2516d835d0, 53194 bytes, SHA-256 2e396fe3c65e804a3bf0a8ac8511ab56d7f769bd9cfd42c0174d9f28f9073cb0). Coder CI PASS 101 Deep cases / 13 curated mutants; Terra's PARTIAL at prior HEAD remains the independent verdict until delta review. Prior run 46225219500 verified both prior #117 reports (failed and passed) and their indices. This push invokes the existing trusted reconciler, not a change in its permission or scope.
