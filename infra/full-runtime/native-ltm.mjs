import {digest, boundedJSON} from './provider-wire.mjs';
import {modelRevision, readProjectBody} from './project.mjs';
import {RUN_ID, loadStoredRun, validRun} from './project-runs.mjs';
import {initRunArtifacts} from './project-run-artifacts.mjs';
import {validFeedback} from './run-narrative.mjs';
import {writeNativeText, loadNativeText, nativeBlobManifest, nativeStorageStatus,nativeAdmission,commitNativeBlobManifest,enqueueNativeCatalog} from './native-ltm-storage.mjs';
import {byteLength,putArtifactText,readArtifactText} from './artifact-blob.mjs';

const empty = status => new Response(null, {status});
const SHA = /^[a-f0-9]{64}$/;
const numeric = Number.isFinite;
const method = name => ({euler:'Euler', rk4:'RK4', rk2:'RK2'})[String(name).toLowerCase()];
const samePartition = (id, partition) => JSON.stringify([partition, id]);

function nativeFeedback(data) {
  const {series:{time}, loops, periods, links} = data;
  const aligned = scores => Array.isArray(scores) && scores.length === time.length && scores.every(x=>x===null || numeric(x));
  function activity(scores) {
    if (scores == null) return 'unavailable';
    if (scores.some(x=>x!==null && x!==0)) return 'observed';
    return scores.includes(null) ? 'incomplete' : 'zero_on_saved_grid';
  }
  const edgeKey = (from, to) => JSON.stringify([from,to]);
  const edges = new Map(links.map(e => [edgeKey(e.from,e.to), e]));
  if (links.some(e => e.raw !== null && !aligned(e.raw))) throw Error('INVALID_LINK_SERIES');
  // A single shared sample grid keeps the original tool payload bounded.
  // Exact scores at every saved time remain available in the immutable /ltm record.
  const count = Math.min(time.length,100);
  const indices = Array.from({length:count},(_,i)=>count===1?0:Math.round(i*(time.length-1)/(count-1)));
  const identifiers = new Map();
  const unique = new Set();
  const feedbackLoops = loops.map(loop => {
    const {cycle, partition, signed} = loop;
    if (!cycle.length || (signed !== null && (!aligned(signed) || signed.some(x => Math.abs(x)>1+1e-12))))
      throw Error('INVALID_LOOP_SERIES');
    const identifier = 'P' + partition + '/' + loop.id.toUpperCase();
    if (unique.has(identifier)) throw Error('DUPLICATE_LOOP');
    unique.add(identifier);
    identifiers.set(samePartition(loop.id, partition), identifier);
    const path = cycle.map((from,i) => {
      const to = cycle[(i+1)%cycle.length];
      const edge = edges.get(edgeKey(from,to));
      return {from, to, polarity: edge?.polarity ?? '?',
        activity:activity(edge?.raw)};
    });
    return {identifier, links:path, polarity: ({R:'+',B:'-'})[loop.polarity] ?? '',
      nativePolarity:loop.polarity, partition, signedRelativeScores:signed && indices.map(i=>signed[i]),
      activity:activity(signed)};
  });
  const dominantLoopsByPeriod = periods.map(p => ({...p,
    dominantLoops:p.dominantLoops.map(id=>identifiers.get(samePartition(id,p.partition)))}));
  return {valid:loops.length>0 && periods.length>0, feedbackLoops, dominantLoopsByPeriod,
    scoreTimes:indices.map(i=>time[i]),
    normalization:'sum of absolute native loop scores within each Simlin partition at the same time',
    dominanceRule:'pysimlin 0.8.5 Run.dominant_periods', activitySamples:time.length};
}

export async function projectNativeLtm(request, storage, runId, simulate, blobs=null) {
  if (!RUN_ID.test(runId)) return empty(404);
  const {sql} = storage;
  if (request.method === 'GET') {
    let body;try{body=await loadNativeText(sql,runId,'ltm',blobs);}catch(e){return empty(nativeStorageStatus(e));}
    return body === undefined ? empty(404) : new Response(body,{headers:{'content-type':'application/json','cache-control':'no-store',...(nativeBlobManifest(sql,runId)?{'x-buffalo-artifact-storage':'r2'}:{})}});
  }
  if (request.method !== 'PUT') return empty(405);
  const input = await readProjectBody(request,1024);
  if (input.error) return empty(input.error);
  const {revision, model_sha256} = input.value ?? {};
  if (!Number.isSafeInteger(revision) || revision<1 || !SHA.test(model_sha256) ||
      Object.keys(input.value).length!==2) return empty(422);
  const model = modelRevision(sql,revision);
  if (!model) return empty(404);
  if (await digest(model.body)!==model_sha256) return empty(409);
  const replay = async () => {
    let row;try{row=await loadStoredRun(sql,runId,blobs);}catch(e){return empty(nativeStorageStatus(e));}
    if (!row) return null;
    const run = JSON.parse(row.body);
    return empty(run.simulator.source==='server' && run.revision===revision && run.model_sha256===model_sha256 ? 204 : 409);
  };
  const previous = await replay();
  if (previous) return previous;
  const kinds=['run','ltm','feedback'];
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const identityMatches=a=>a.revision===revision&&a.model_sha256===model_sha256;
  // Prepared references are emitted only after native semantic validation.
  // A replay may finish admission from exact R2 bytes, never run the solver.
  const finish=async attempt=>{
    if(!identityMatches(attempt))return empty(409);
    if(attempt.state!=='prepared'||!blobs?.bucket)return empty(503);
    if(!attempt.refs||!kinds.every(k=>Object.hasOwn(attempt.refs,k)))return empty(503);
    try{for(const k of kinds)await readArtifactText(blobs.bucket,blobs.scope,attempt.refs[k]);}
    catch(e){return empty(nativeStorageStatus(e));}
    const committed=storage.transactionSync(()=>{
      const current=nativeAdmission(sql,runId);
      if(!current||!identityMatches(current)||!same(current.refs,attempt.refs))return false;
      if(sql.exec('SELECT 1 FROM simulation_runs WHERE run_id=?',runId).toArray().length)return false;
      if(current.state!=='prepared')return false;
      initRunArtifacts(sql);
      commitNativeBlobManifest(sql,runId,current.refs);
      sql.exec('INSERT INTO simulation_runs(run_id,revision,model_sha256,body) VALUES (?,?,?,?)',runId,revision,model_sha256,'');
      sql.exec('INSERT INTO run_artifacts(run_id,artifact_id,body) VALUES (?,?,?)',runId,'feedback','');
      sql.exec("UPDATE native_r2_attempts SET state='committed' WHERE run_id=?",runId);
      enqueueNativeCatalog(sql,runId);
      return true;
    });
    if(committed)return empty(201);
    return await replay()??empty(409);
  };
  const attempt=nativeAdmission(sql,runId);
  if(attempt)return finish(attempt);
  if(blobs?.enabled&&!blobs.bucket)return empty(503);
  const {specs} = JSON.parse(model.body);
  if (!specs || ![specs.dt,specs.startTime,specs.stopTime].every(numeric) || specs.dt<=0 ||
      specs.stopTime<specs.startTime || (specs.stopTime-specs.startTime)/specs.dt>100000 ||
      !method(specs.integrationMethod ?? 'Euler') ||
      (specs.saveStep !== undefined && (!numeric(specs.saveStep) || specs.saveStep<specs.dt))) return empty(422);
  const settings = {startTime:specs.startTime,stopTime:specs.stopTime,dt:specs.dt,
    timeUnits:specs.timeUnits ?? 'Time',integrationMethod:method(specs.integrationMethod ?? 'Euler')};
  if(blobs?.enabled){
    const claimed=storage.transactionSync(()=>{
      if(nativeAdmission(sql,runId)||sql.exec('SELECT 1 FROM simulation_runs WHERE run_id=?',runId).toArray().length)return false;
      sql.exec("INSERT INTO native_r2_attempts(run_id,revision,model_sha256,state) VALUES (?,?,?,'reserved')",runId,revision,model_sha256);
      return true;
    });
    if(!claimed){
      const concurrent=await replay();if(concurrent)return concurrent;
      const pending=nativeAdmission(sql,runId);return pending?finish(pending):empty(409);
    }
  }
  const response = await simulate(model.body);
  if (!response.ok) return empty(response.status);
  let runBody, feedbackBody, evidenceBody;
  try {
    const data = await boundedJSON(response.body,12*1024*1024);
    const actual = data.specs;
    const step = v => typeof v === 'string' && /^1\/[1-9]\d*$/.test(v) ? 1/Number(v.slice(2)) : Number(v);
    const execution = {integrationMethod:method(actual.method ?? 'Euler'),dt:step(actual.dt)};
    if (data.version!=='0.8.5' || !SHA.test(data.implementation_sha256) || !SHA.test(data.xmile_sha256) ||
        execution.integrationMethod!==settings.integrationMethod || execution.dt!==settings.dt ||
        actual.startTime!==settings.startTime || actual.endTime!==settings.stopTime ||
        (specs.saveStep!==undefined && step(actual.saveStep??actual.dt)!==specs.saveStep)) return empty(422);
    const source = {name:'pysimlin',version:data.version,implementation_sha256:data.implementation_sha256};
    const run = {revision,model_sha256,settings,execution,simulator:{...source,source:'server'},series:data.series};
    if (!validRun(run,'server')) return empty(422);
    const content = nativeFeedback(data);
    if (content.valid && !validFeedback(content,run.series.time)) return empty(422);
    runBody = JSON.stringify(run);
    const identity = {run_id:runId,run_sha256:await digest(runBody)};
    evidenceBody = JSON.stringify({...identity, revision, model_sha256, source, xmile_sha256:data.xmile_sha256,
      specs:actual, mode:data.mode, time:data.series.time, links:data.links, loops:data.loops, periods:data.periods});
    content.provenance = {...identity,revision,model_sha256,engine:source.name,version:source.version};
    feedbackBody = JSON.stringify({...identity,source:{...source,evidence_sha256:await digest(evidenceBody)},content});
  } catch { return empty(422); }
  if(blobs?.enabled){
    const bodies=[runBody,evidenceBody,feedbackBody],refs={};
    for(const [i,k] of kinds.entries())refs[k]={sha256:await digest(bodies[i]),bytes:byteLength(bodies[i])};
    // Persist the exact expected bytes' identities before any external write.
    storage.transactionSync(()=>{
      const reserved=nativeAdmission(sql,runId);
      if(!reserved||reserved.state!=='reserved'||!identityMatches(reserved))throw Error('NATIVE_ADMISSION_STATE');
      sql.exec("UPDATE native_r2_attempts SET state='prepared',refs=? WHERE run_id=?",JSON.stringify(refs),runId);
    });
    try{
      for(const [i,k] of kinds.entries()){
        const stored=await putArtifactText(blobs.bucket,blobs.scope,bodies[i]);
        if(!same(stored,refs[k]))throw Error('ARTIFACT_OBJECT_CORRUPT');
      }
    }catch(e){return empty(nativeStorageStatus(e));}
    return finish(nativeAdmission(sql,runId));
  }
  const committed=storage.transactionSync(()=>{
    if(nativeAdmission(sql,runId)||sql.exec('SELECT 1 FROM simulation_runs WHERE run_id=?',runId).toArray().length)return false;
    initRunArtifacts(sql);
    writeNativeText(sql,runId,'run',runBody);
    writeNativeText(sql,runId,'ltm',evidenceBody);
    writeNativeText(sql,runId,'feedback',feedbackBody);
    sql.exec('INSERT INTO simulation_runs(run_id,revision,model_sha256,body) VALUES (?,?,?,?)',runId,revision,model_sha256,'');
    sql.exec('INSERT INTO run_artifacts(run_id,artifact_id,body) VALUES (?,?,?)',runId,'feedback','');
    return true;
  });
  return committed?empty(201):(await replay()??empty(409));
}
