# Buffalo: artifact storage architecture (B1.S)

Status: offline increment B1.S1; implementation and CI pending. No live resource created, deployed or migrated.

## Responsibility split

- Durable Object (project): authorization boundary via trusted service binding and DO identity; concurrency, revision/turn uniqueness, authoritative committed manifest. Existing legacy reads preserved.
- R2: private immutable exact-byte evidence, including visualization records, later source documents, datasets, full trajectories, LTM reports and search traces. Key projects/<DO identity>/sha256/<digest>.json; do not accept arbitrary caller keys. No public bucket access. Full UTF-8 body SHA-256 and byte count, conditional create and readback. Future binary/streaming codec must explicitly record format and digest of raw bytes.
- D1: separate derived index of committed manifests for discovery by project, type, run, revision, turn, timestamp, digest and object size. Do not store large bodies or make the catalog the permission boundary. Do not reuse control-plane lab database. Plan schema/migrations and local tests before configuring a real DB.

## Commit protocol

1. Authorize project, validate record against historical source evidence, reject existing conflicting IDs/turns.
2. Put content-addressed object conditionally, verify bytes.
3. In DO transaction recheck conflict; insert pointer and mark authoritative record committed. Migration: same-byte PUT of legacy record, remove inline body only in this transaction. Read exact bytes from reference; if missing or corrupt, report error, do not return stale/partial content.
4. Future D1 indexing: durable outbox in same DO transaction, idempotent upsert by project+artifact ID, exact immutable identity, mark delivered only after readback. Index failure never invalidates committed object or implies no record; expose pending status and explicit reconciliation. D1 discovery must verify DO authorization and current manifest.
5. Orphan handling: R2 write can succeed before DO commit or acknowledge ambiguously. Replay exact record checks object and manifest. Do not delete objects automatically; future bounded inventory/reconciliation against committed manifests and pending writes, grace period, dry-run report before authorized cleanup.

## Limits and rollout

B1.S1 uses bounded JSON parsing at 4 MiB in R2 mode, not a product storage cap; existing SVG validation remains 220 kB per image. Test a 3 MiB raw storage object independently of visual validation; larger datasets need stream/multipart and incrementally verified validation, not merely raising Worker memory limits. Do not misrepresent 3 MiB test as large visualization workload. Preserve original API, no migration of other record families yet. Verify isolation, exact digest, corrupted/missing object and ambiguous retry behavior. No automatic download/render of untrusted SVG into DOM.

For isolated local tests the Miniflare binding is ARTIFACTS. Production template is intentionally unchanged/disabled; later approved config will bind ARTIFACTS to a private R2 bucket and set FULL_ARTIFACT_R2=true. Before any live activation check actual account resources, permissions, cost, migration dry-run, rollback/read compatibility, and evidence of restart. Never point tests at production R2. No deploy or spending authorized by this change.

References: https://developers.cloudflare.com/r2/api/workers/workers-api-reference/ ; https://developers.cloudflare.com/workers/testing/miniflare/storage/r2/ .
