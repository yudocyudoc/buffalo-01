// Structural analysis bound to an immutable saved model revision.
//
// The analysis is computed here, from the exact stored revision text, by the
// deterministic analyzer. It is not a client report. The first read of a
// (revision, analyzer version) pair stores the serialized record; later reads
// return those exact bytes, so a revision's analysis cannot drift silently if
// the analyzer changes: a new analyzer version produces a new row.
import {digest} from './provider-wire.mjs';
import {modelRevision} from './project.mjs';
import {analyzeStructure, STRUCTURE_ANALYZER_VERSION} from './structure-analysis.mjs';

export function structureTable(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS structure_analyses (
    rev INTEGER NOT NULL, analyzer_version TEXT NOT NULL, body TEXT NOT NULL, sha256 TEXT NOT NULL,
    PRIMARY KEY (rev, analyzer_version))`);
}

const status = n => new Response(null, {status: n});

export async function projectStructure(request, storage, revision) {
  if (request.method !== 'GET') return new Response(null, {status: 405, headers: {Allow: 'GET'}});
  const sql = storage.sql;
  structureTable(sql);
  const row = modelRevision(sql, revision);
  if (!row) return status(404);
  const modelHash = await digest(row.body);
  const stored = sql.exec('SELECT body,sha256 FROM structure_analyses WHERE rev=? AND analyzer_version=?',
    revision, STRUCTURE_ANALYZER_VERSION).toArray()[0];
  let body = stored?.body, hash = stored?.sha256;
  if (!stored) {
    let model;
    try { model = JSON.parse(row.body); } catch { return status(422); }
    const record = {revision, model_sha256: modelHash, ...analyzeStructure(model)};
    const candidate = JSON.stringify(record);
    const candidateHash = await digest(candidate);
    // A concurrent first read may have stored the same deterministic record.
    storage.transactionSync(() => {
      const again = sql.exec('SELECT body,sha256 FROM structure_analyses WHERE rev=? AND analyzer_version=?',
        revision, STRUCTURE_ANALYZER_VERSION).toArray()[0];
      if (again) { body = again.body; hash = again.sha256; return; }
      sql.exec('INSERT INTO structure_analyses(rev,analyzer_version,body,sha256) VALUES (?,?,?,?)',
        revision, STRUCTURE_ANALYZER_VERSION, candidate, candidateHash);
      body = candidate; hash = candidateHash;
    });
  }
  return new Response(body, {headers: {
    'content-type': 'application/json', 'cache-control': 'no-store', etag: '"' + revision + '"',
    'x-buffalo-model-sha256': modelHash, 'x-buffalo-analysis-sha256': hash,
    'x-buffalo-analyzer-version': STRUCTURE_ANALYZER_VERSION,
  }});
}
