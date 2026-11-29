# Buffalo Research Custody — initial migration

Scope: exactly 15 original Actions ZIPs: nine frozen BRG inputs and six historical BRG reports (including #112 failed CI and superseded #113 report). Total 3445335 bytes. Manifest records GitHub artifact/run/head, original expiry, SHA-256, size and disposition. Metadata checked against GitHub Actions; historical byte verification independent of this module. Original #115 HEAD `74951bf05bca47e535710425f0df5960632d15b4` is preserved; Terra's REJECT is still outstanding, and a BRG CI PASS is not scientific acceptance.

Cloudflare R2: private `buffalo-research-custody`, Standard, no public domain, no object expiry rule, indefinite lock on `sha256/` while the rule remains enabled. R2 is not a trust anchor by itself: Git-tracked SHA-256 is the expected identity. Content-addressed keys, no delete, exact size and digest on independent GET. S3 uses conditional PUT If-None-Match: *. REST bootstrap checks existing bytes and the indefinite lock before each new PUT; REST conditional PUT is not documented, so the bucket lock is the overwrite protection. A failed PUT followed by matching readback means remote bytes verified, not necessarily that this process created them. A mismatch blocks, including existing objects. Partial remote publication is possible (no multi-object transaction); rerun safely after resolving failures. No content is regenerated, recompressed or replaced. New local outputs use no-clobber links after batch validation.

## Bootstrap with existing credential (user authorized)

The repository already contains `CLOUDFLARE_API_TOKEN`. The exact migration branch push job uses that existing bearer token for REST upload and download only. No PR job receives it, no token is printed, no lock changes, no public access. This bootstrap does not assume the existing token is bucket-scoped; permission failures block. It is not intended as the permanent CI credential. Remove the bootstrap trigger once verified. The S3 implementation remains available for narrower credentials.

## Optional future S3 configuration

In Cloudflare R2, create an **Object Read & Write** S3 API token restricted to the specific bucket (not account-wide or Worker deploy token). Keep credentials out of chat, repo, reports and logs. In GitHub repository Settings > Environments, create `buffalo-custody`, restrict deployment branches to exactly `research/buffalo-custody` and require reviewer approval if available. Add environment secrets `BUFFALO_R2_ACCESS_KEY_ID`, `BUFFALO_R2_SECRET_ACCESS_KEY`. Add repository Actions variable `BUFFALO_CUSTODY_ENABLED=true` only after reviewing the exact branch and configuring secrets. No PR job receives credentials. The original S3 workflow gate can be reinstated when narrow credentials are available; current bootstrap uses REST instead. Do not broaden trigger or share secrets with pull_request. For future restore-only operation create a distinct Object Read Only token.

## Local commands

Python 3.12+, authenticated gh CLI, and for S3 AWS CLI v2 supporting --if-none-match. Use --backend rest with existing CLOUDFLARE_API_TOKEN for the REST bootstrap. Set credentials securely in the process environment, never on the command line. Use a directory **outside the checkout** for ZIPs and reports.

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
