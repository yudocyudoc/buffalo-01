// Manual orchestration of one batch of the seeded-error experiment on the
// private runtime: one project and one grant per case (LIMIT calls each),
// disabled between cases, graded offline after cleanup. The batch comes from
// SEEDED_BATCH; its single-use Worker and image names include the batch.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {api,query} from '../private-merlin/manual-r.mjs';
import {CLEANUP_WAIT_MS} from '../buffalo-r1/timing.mjs';
import {BATCHES,LIMIT,GRANT_MINUTES,approvalFor,appName,operatorName,batchOf,caseFor,probeId,projectId,validGrant} from './remote-seeded-cases.mjs';
import {grade} from './seeded-grade.mjs';
const ACCOUNT='e0cb52526a69c0f48f001901a5b9a640';
const folder='infra/full-runtime/',out=process.env.RUNNER_TEMP+'/buffalo-full-seeded';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const save=(name,x)=>{mkdirSync(out,{recursive:true});writeFileSync(out+'/'+name+'.json',JSON.stringify(x,null,2)+'\n')};
const load=name=>JSON.parse(readFileSync(out+'/'+name+'.json'));
export function configs(runtime,operator,ref,source,name,run_id,expires){
 const batch=batchOf(name),APP=appName(batch),OP=operatorName(batch),c=caseFor(name);
 assert.match(ref,new RegExp('^registry\\.cloudflare\\.com/'+ACCOUNT+'/'+APP+'@sha256:[a-f0-9]{64}$'));
 const disabled={runtime:structuredClone(runtime),operator:structuredClone(operator)};
 assert.equal(disabled.runtime.name,'buffalo-full-private');assert.equal(disabled.operator.name,'buffalo-full-edit-operator');
 for(const x of Object.values(disabled)){assert.equal(x.workers_dev,false);assert.equal(x.preview_urls,false);assert.deepEqual(x.triggers.crons,[]);assert(!x.routes&&!x.ai)}
 assert.equal(disabled.runtime.vars.RUNTIME_ENABLED,'false');assert.equal(disabled.runtime.vars.ENGINE_INFERENCE_ENABLED,'false');
 assert(!('FULL_STRUCTURE_TOOLS' in disabled.runtime.vars));
 disabled.runtime.name=APP;disabled.runtime.containers[0].name=APP;disabled.runtime.containers[0].images.base.image=ref;
 disabled.operator.name=OP;disabled.operator.main='remote-seeded-operator.mjs';disabled.operator.services[0].service=APP;
 disabled.operator.vars={FULL_SEEDED_GRANT:'null'};
 const armed=structuredClone(disabled);
 const g={case_name:name,arm:c.arm,agent:c.agent,batch,project:projectId(name),max_calls:LIMIT,source_commit:source,image_digest:ref.split('@')[1],run_id,expires};
 Object.assign(armed.runtime.vars,{RUNTIME_ENABLED:'true',ENGINE_INFERENCE_ENABLED:'true',AI_PROJECT:g.project,AI_MAX_CALLS:String(LIMIT),
  AI_EXPIRES_AT:new Date(expires).toISOString(),ENGINE_REJECTED_CAPTURE:'private-experiment',ENGINE_DEFERRED_NARRATIVE:'true',
  ...(c.arm==='structure'?{FULL_STRUCTURE_TOOLS:'true'}:{})});
 armed.runtime.ai={binding:'AI'};armed.operator.vars.FULL_SEEDED_GRANT=JSON.stringify(g);armed.operator.triggers.crons=['* * * * *'];
 return{disabled,armed,g};
}
const batchEnv=()=>{const b=Number(process.env.SEEDED_BATCH);assert(BATCHES[b],'SEEDED_BATCH');return b;};
function generate(name,expires,id){
 const r=load('registry');assert.equal(r.source_commit,process.env.GITHUB_SHA);
 const result=configs(JSON.parse(readFileSync(folder+'wrangler.template.json')),JSON.parse(readFileSync(folder+'wrangler.edit-operator.template.json')),r.ref,r.source_commit,name,id,expires);
 for(const [mode,cs] of Object.entries({disabled:result.disabled,armed:result.armed}))for(const [kind,c] of Object.entries(cs))
  writeFileSync(folder+'wrangler.seeded-'+kind+'-'+mode+'.json',JSON.stringify(c,null,2));
 save('grant',result.g);return result.g;
}
async function unused(names){
 const n=await query('SELECT COUNT(*) AS n FROM buffalo_stage3b8r1_receipts WHERE probe_id IN ('+names.map(()=>'?').join(',')+') OR status=?',[...names.map(probeId),'CLAIMED']);
 assert.equal(n[0].n,0,'SEEDED_ALREADY_CLAIMED_OR_OTHER_ACTIVE');
}
async function zeroContainers(){
 const apps=await api('/containers/applications');assert.equal((await api('/containers/usage')).usage?.instances,0);
 for(const a of apps){assert.equal(a.health?.instances?.active,0);assert.equal(a.health?.instances?.starting,0);assert.deepEqual(await api('/containers/applications/'+a.id+'/instances-v2?state=active&per_page=100'),[])}
 return apps;
}
async function privateCheck(batch,name,armed,hasSecret=armed){
 const [sub,schedules,settings,secrets]=await Promise.all(['subdomain','schedules','settings','secrets'].map(k=>api('/workers/scripts/'+name+'/'+k)));
 assert.equal(sub.enabled,false);assert.equal(sub.previews_enabled,false);
 const bindings=settings.bindings,value=k=>bindings.find(b=>b.name===k)?.text;
 if(name===appName(batch)){
  assert.equal(value('RUNTIME_ENABLED'),String(armed));assert.equal(value('ENGINE_INFERENCE_ENABLED'),String(armed));
  assert.equal(bindings.some(b=>b.name==='AI'),armed);
  if(armed){
   const g=load('grant');assert.equal(value('AI_PROJECT'),g.project);assert.equal(value('AI_MAX_CALLS'),String(LIMIT));assert.equal(value('AI_EXPIRES_AT'),new Date(g.expires).toISOString());
   assert.equal(value('ENGINE_REJECTED_CAPTURE'),'private-experiment');assert.equal(value('ENGINE_DEFERRED_NARRATIVE'),'true');
   // The arm is enforced at the transport too: the gateway strips the tool unless enabled.
   assert.equal(value('FULL_STRUCTURE_TOOLS'),g.arm==='structure'?'true':undefined);
  }
  else for(const k of ['AI_PROJECT','AI_MAX_CALLS','AI_EXPIRES_AT','ENGINE_REJECTED_CAPTURE','ENGINE_DEFERRED_NARRATIVE','FULL_STRUCTURE_TOOLS'])assert(!bindings.some(b=>b.name===k));
 }else assert.equal(value('FULL_SEEDED_GRANT'),armed?JSON.stringify(load('grant')):'null');
 assert.equal(secrets.length,hasSecret?1:0);if(hasSecret)assert.equal(secrets[0].name,'APP_AUTH_KEY');
 assert.equal(schedules.schedules.length,armed&&name===operatorName(batch)?1:0);
}
async function cleanCheck(batch,hasSecret=false){
 await zeroContainers();const workers=await api('/workers/scripts');
 for(const n of [appName(batch),operatorName(batch)])if(workers.some(w=>w.id===n||w.name===n))await privateCheck(batch,n,false,hasSecret);
}
async function waitClean(batch,hasSecret,ms){
 const deadline=Date.now()+ms;
 for(;;){try{await cleanCheck(batch,hasSecret);return}catch(e){if(Date.now()>=deadline)throw e;await sleep(5000)}}
}
async function main(){
 const [phase,name]=process.argv.slice(2);
 const batch=batchEnv(),names=BATCHES[batch],APP=appName(batch),OP=operatorName(batch);
 if(phase==='cases'){console.log(names.join(' '));return;}
 if(phase==='app'){console.log(APP);return;}
 if(phase==='summary'){
  const receipts=Object.fromEntries(names.map(n=>{try{return [n,load(n)]}catch{return [n,undefined]}}));
  const report=grade(names,receipts);save('summary',{batch,...report});
  const s=report.summary;
  console.log('FULL_REMOTE_SEEDED_BATCH '+JSON.stringify({batch,graded:s.graded,observed:s.observed,infrastructure_complete:s.infrastructure_complete,
   corrected:{run:s.primary.run,structure:s.primary.structure},controls:{run:s.run.controls.no_harm,structure:s.structure.controls.no_harm},
   structure_tool_sessions:s.structure.structure_tool.sessions_calling}));
  // A failed repair is a measured result; only incomplete infrastructure fails the job.
  assert(s.infrastructure_complete,'SEEDED_RUN_INFRASTRUCTURE_INCOMPLETE');return;
 }
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,ACCOUNT);assert(process.env.CLOUDFLARE_API_TOKEN);
 if(phase==='preflight'){
  assert.equal(process.env.SEEDED_APPROVAL,approvalFor(batch),'SEEDED_APPROVAL_MISMATCH');
  const apps=await zeroContainers();await unused(names);const workers=await api('/workers/scripts');
  assert(!workers.some(w=>[APP,OP].includes(w.id??w.name))&&!apps.some(a=>a.name===APP),'SEEDED_RESOURCES_ALREADY_EXIST');
  save('preflight',{status:'UNUSED_AND_ZERO_ACTIVE',batch});
 }else if(phase==='configs')generate(names[0],0,randomUUID());
 else if(phase==='arm'){
  assert(names.includes(name));await unused([name]);await waitClean(batch,true,120000);
  const g=generate(name,Date.now()+GRANT_MINUTES*60000,randomUUID());assert(validGrant(g));
 }else if(phase==='check-runtime-armed'){
  const g=load('grant');assert(validGrant(g));await unused([g.case_name]);await zeroContainers();await privateCheck(batch,APP,true);await privateCheck(batch,OP,false,true);
 }else if(phase==='observe'){
  const g=load('grant');
  while(Date.now()<g.expires+120000){
   const rows=await query('SELECT run_id,status,receipt_json FROM buffalo_stage3b8r1_receipts WHERE probe_id=?',[probeId(g.case_name)]);
   if(rows.length===1&&rows[0].status!=='CLAIMED'){
    const x=JSON.parse(rows[0].receipt_json);assert.equal(x.probe_id,probeId(g.case_name));assert.equal(x.run_id,g.run_id);
    assert.equal(rows[0].run_id,g.run_id);assert.equal(x.status,rows[0].status);assert.deepEqual(x.approval,g);
    save(g.case_name,x);console.log('FULL_REMOTE_SEEDED_MEASURED '+g.case_name+' '+x.status);
    // Stop uncertainty is an infrastructure failure: do not arm further cases.
    assert(x.container_stopped||x.failure_stage==='FRESH_PROJECT','STOP_UNCONFIRMED');
    return;
   }
   await sleep(10000);
  }
  throw Error('SEEDED_NO_TERMINAL_RECEIPT_NO_RETRY');
 }else if(phase==='between')await waitClean(batch,true,120000);
 else if(phase==='remove-secrets'){
  const workers=await api('/workers/scripts');for(const n of [OP,APP]){
   if(!workers.some(w=>w.id===n||w.name===n))continue;
   const secrets=await api('/workers/scripts/'+n+'/secrets');
   if(secrets.some(s=>s.name==='APP_AUTH_KEY'))await api('/workers/scripts/'+n+'/secrets/APP_AUTH_KEY','DELETE');
  }
 }else if(phase==='cleanup'){
  await waitClean(batch,false,CLEANUP_WAIT_MS);save('cleanup',{status:'ZERO_ACTIVE_AND_DISABLED_NO_AI_OR_SECRETS',batch});
 }else throw Error('UNKNOWN_PHASE');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1});
