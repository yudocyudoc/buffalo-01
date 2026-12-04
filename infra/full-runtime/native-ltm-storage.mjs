import {readArtifactText} from './artifact-blob.mjs';
function table(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS native_ltm_parts (run_id TEXT, kind TEXT, part INTEGER, body TEXT NOT NULL, PRIMARY KEY(run_id,kind,part))');
}

// A native integration grid can exceed the SQLite row limit. Store complete JSON
// in ordered chunks inside the same transaction as the parent run and feedback.
export function writeNativeText(sql,id,kind,body) {
  table(sql);
  let part=0;
  for (let start=0;start<body.length;) {
    let end=Math.min(start+128*1024,body.length);
    if (end<body.length && /[\uD800-\uDBFF]/.test(body[end-1])) end--;
    sql.exec('INSERT INTO native_ltm_parts VALUES (?,?,?,?)',id,kind,part++,body.slice(start,end));
    start=end;
  }
}

export function readNativeText(sql,id,kind) {
  table(sql);
  const parts=sql.exec('SELECT body FROM native_ltm_parts WHERE run_id=? AND kind=? ORDER BY part',id,kind).toArray();
  return parts.length ? parts.map(row=>row.body).join('') : undefined;
}

 // The manifest is atomic for the entire native run/ltm/feedback bundle.
 // A committed reference must never fall back to old SQLite chunks.
export function nativeBlobManifest(sql,id){
 sql.exec('CREATE TABLE IF NOT EXISTS native_ltm_blob_manifests (run_id TEXT PRIMARY KEY, refs TEXT NOT NULL)');
 const row=sql.exec('SELECT refs FROM native_ltm_blob_manifests WHERE run_id=?',id).toArray()[0];
 return row?JSON.parse(row.refs):null;
}
export async function loadNativeText(sql,id,kind,blobs){
 const refs=nativeBlobManifest(sql,id);
 if(!refs){
  const exists=name=>sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?",name).toArray().length===1;
  const committed=exists('native_r2_attempts')&&sql.exec("SELECT 1 FROM native_r2_attempts WHERE run_id=? AND state='committed'",id).toArray().length;
  const indexed=exists('native_catalog_outbox')&&sql.exec('SELECT 1 FROM native_catalog_outbox WHERE run_id=?',id).toArray().length;
  if(committed||indexed)throw Error('ARTIFACT_REF_MISSING');
  const body=readNativeText(sql,id,kind);
  if(body===undefined&&['run','ltm','feedback'].includes(kind)&&exists('simulation_runs')&&sql.exec("SELECT 1 FROM simulation_runs WHERE run_id=? AND body=''",id).toArray().length)throw Error('ARTIFACT_REF_MISSING');
  return body;
 }
 if(!Object.hasOwn(refs,kind))throw Error('ARTIFACT_REF_MISSING');
 return readArtifactText(blobs?.bucket,blobs?.scope,refs[kind]);
}
export function nativeStorageStatus(e){
 return e?.message==='ARTIFACT_OBJECT_CORRUPT'?502:503;
}
export function commitNativeBlobManifest(sql,id,refs){
 if(nativeBlobManifest(sql,id))throw Error('NATIVE_MANIFEST_ALREADY_EXISTS');
 sql.exec('INSERT INTO native_ltm_blob_manifests(run_id,refs) VALUES (?,?)',id,JSON.stringify(refs));
 table(sql);
 sql.exec('DELETE FROM native_ltm_parts WHERE run_id=?',id);
}

// One native solver invocation per R2-admission ID, even after an ambiguous
// storage response. No body is kept in the attempt ledger.
export function nativeAdmission(sql,id){
 sql.exec("CREATE TABLE IF NOT EXISTS native_r2_attempts (run_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, model_sha256 TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','prepared','committed')), refs TEXT)");
 const row=sql.exec('SELECT revision,model_sha256,state,refs FROM native_r2_attempts WHERE run_id=?',id).toArray()[0];
 return row?{...row,refs:row.refs===null?null:JSON.parse(row.refs)}:null;
}

 // Native catalog outbox is a projection of the committed bundle, never an
 // admission authority. No fabricated conversation, turn or timestamp.
export function initNativeCatalogOutbox(sql){
 sql.exec("CREATE TABLE IF NOT EXISTS native_catalog_outbox (seq INTEGER PRIMARY KEY, run_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('pending','delivered')), last_error TEXT)");
}
export function enqueueNativeCatalog(sql,id){
 initNativeCatalogOutbox(sql);
 const parent=sql.exec('SELECT seq,body FROM simulation_runs WHERE run_id=?',id).toArray()[0];
 if(!parent||parent.body!==''||!nativeBlobManifest(sql,id))throw Error('NATIVE_CATALOG_MANIFEST_MISSING');
 sql.exec("INSERT INTO native_catalog_outbox(seq,run_id,state) VALUES (?,?,'pending') ON CONFLICT(run_id) DO NOTHING",parent.seq,id);
}
