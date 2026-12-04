import {readProjectBody} from './project.mjs';
import {RUN_ID, loadStoredRun} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
import {assessRunFeedback, validFeedback, validFeedbackSource, validNarrative} from './run-narrative.mjs';

import {loadNativeText,nativeBlobManifest,nativeStorageStatus} from './native-ltm-storage.mjs';

const empty = status => new Response(null, {status});
export function initRunArtifacts(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS run_artifacts (run_id TEXT NOT NULL, artifact_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(run_id,artifact_id))');
}

// Compare JSON objects by field and arrays in order. The expected shape is server-generated.
function matchesAssessment(actual, expected) {
  if (actual === expected) return true;
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object' ||
      Array.isArray(actual) !== Array.isArray(expected)) return false;
  const keys = Object.keys(expected);
  return keys.length === Object.keys(actual).length &&
    keys.every(k => Object.hasOwn(actual, k) && matchesAssessment(actual[k], expected[k]));
}

export async function projectRunArtifact(request, storage, runId, narrativeId, blobs=null) {
  if (!RUN_ID.test(runId) || (narrativeId !== undefined && !RUN_ID.test(narrativeId))) return empty(404);
  if (!['GET', 'PUT'].includes(request.method)) return empty(405);
  const sql = storage.sql;
  let run;try{run=await loadStoredRun(sql,runId,blobs);}catch(e){return empty(nativeStorageStatus(e));}
  if (!run) return empty(404);
  initRunArtifacts(sql);
  const rawLookup=id=>sql.exec('SELECT body FROM run_artifacts WHERE run_id=? AND artifact_id=?',runId,id).toArray()[0];
  const lookup=async id=>{const row=rawLookup(id);return row?.body===''?{body:await loadNativeText(sql,runId,id,blobs)}:row;};
  const id = narrativeId ?? 'feedback';
  if (request.method === 'GET') {
    let row;try{row=await lookup(id);}catch(e){return empty(nativeStorageStatus(e));}
    return row ? new Response(row.body, {headers: {'content-type': 'application/json', 'cache-control': 'no-store',...(id==='feedback'&&nativeBlobManifest(sql,runId)?{'x-buffalo-artifact-storage':'r2'}:{})}}) : empty(404);
  }
  const {value, body, error} = await readProjectBody(request, 512 * 1024);
  if (error) return empty(error);
  // An identical replay of a historical immutable artifact is still an acknowledgement.
  let prior;try{prior=await lookup(id);}catch(e){return empty(nativeStorageStatus(e));}
  if(prior?.body===body)return empty(204);
  // A different body must still pass all source and semantic validation.
  // Only a byte-identical replay bypasses admission, as in the legacy contract.
  if (value?.run_id !== runId || value.run_sha256 !== await digest(run.body)) return empty(409);
  if (narrativeId === undefined) {
    if (!validFeedbackSource(value.source) || !validFeedback(value.content, JSON.parse(run.body).series.time)) return empty(422);
  } else {
    let feedback;try{feedback=await lookup('feedback');}catch(e){return empty(nativeStorageStatus(e));}
    if (!feedback) return empty(404);
    if (value.feedback_sha256 !== await digest(feedback.body)) return empty(409);
    const savedFeedback = JSON.parse(feedback.body);
    const {content} = savedFeedback;
    if (typeof value.prompt !== 'string' || !value.prompt.trim() || !validNarrative(value, content)) return empty(422);
    // New records must carry the exact server-derived assessment. Only the
    // byte-identical historical acknowledgement above can bypass this check.
    let assessment;try{assessment=await assessRunFeedback(JSON.parse(run.body),savedFeedback,()=>loadNativeText(sql,runId,'ltm',blobs));}catch(e){if(String(e?.message).startsWith('ARTIFACT_'))return empty(nativeStorageStatus(e));throw e;}
    if (assessment.dominance.status === 'contradicted' ||
        !Object.hasOwn(value, 'assessment') || !matchesAssessment(value.assessment, assessment)) return empty(422);
  }
  // Preserve semantic 422 before immutable conflict 409, including legacy
  // narratives and R2-backed feedback. Both parent records are immutable.
  if(prior)return empty(409);
  // Only the same-ID insert needs serialization.
  return storage.transactionSync(() => {
    const existing = rawLookup(id);
    if (existing) return empty(existing.body === body ? 204 : 409);
    sql.exec('INSERT INTO run_artifacts(run_id,artifact_id,body) VALUES (?,?,?)', runId, id, body);
    return empty(201);
  });
}
