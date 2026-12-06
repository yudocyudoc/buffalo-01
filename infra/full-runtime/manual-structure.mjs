// Manual orchestration of a structureConformance baseline on the private
// runtime: one project and one grant per case (LIMIT calls each), disabled
// between cases, graded offline after cleanup, per case and per test.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {api,query} from '../private-merlin/manual-r.mjs';
import {CLEANUP_WAIT_MS} from '../buffalo-r1/timing.mjs';
import {CASES,LIMIT,RUN,GROUP,REPLICATES,PREFIX,testNameFor,probeId,projectId,validGrant} from './remote-structure-cases.mjs';
import {MODEL_RETURNED,NO_MODEL,validReceipt} from './remote-structure-operator.mjs';
import {groups,evaluate} from '../../evals/categories/structureConformance.js';
const ACCOUNT='e0cb52526a69c0f48f001901a5b9a640';
export const APP='buffalo-full-structure-'+RUN+'-private',OP='buffalo-full-structure-'+RUN+'-operator';
const folder='infra/full-runtime/',out=process.env.RUNNER_TEMP+'/buffalo-full-structure';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const save=(name,x)=>{mkdirSync(out,{recursive:true});writeFileSync(out+'/'+name+'.json',JSON.stringify(x,null,2)+'\n')};
const load=name=>JSON.parse(readFileSync(out+'/'+name+'.json'));
const tests=groups[GROUP];
export function caseTest(name){
 assert(CASES.includes(name),'UNKNOWN_STRUCTURE_CASE');
 const test=tests.find(t=>t.name===testNameFor(name));assert(test,'STRUCTURE_TEST_MISSING');
 return test;
}
export function requestFor(name){
 const t=caseTest(name);
 return {prompt:t.prompt,problemStatement:t.additionalParameters.problemStatement,backgroundKnowledge:t.additionalParameters.backgroundKnowledge};
}
export function configs(runtime,operator,ref,source,name,run_id,expires){
 assert.match(ref,new RegExp('^registry\\.cloudflare\\.com/'+ACCOUNT+'/'+APP+'@sha256:[a-f0-9]{64}$'));
 assert(CASES.includes(name));
 const disabled={runtime:structuredClone(runtime),operator:structuredClone(operator)};
 assert.equal(disabled.runtime.name,'buffalo-full-private');assert.equal(disabled.operator.name,'buffalo-full-edit-operator');
 for(const c of Object.values(disabled)){assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);assert.deepEqual(c.triggers.crons,[]);assert(!c.routes&&!c.ai)}
 assert.equal(disabled.runtime.vars.RUNTIME_ENABLED,'false');assert.equal(disabled.runtime.vars.ENGINE_INFERENCE_ENABLED,'false');
 disabled.runtime.name=APP;disabled.runtime.containers[0].name=APP;disabled.runtime.containers[0].images.base.image=ref;
 disabled.operator.name=OP;disabled.operator.main='remote-structure-operator.mjs';disabled.operator.services[0].service=APP;
 disabled.operator.vars={FULL_STRUCTURE_GRANT:'null'};
 const armed=structuredClone(disabled);
 const g={case_name:name,test_name:caseTest(name).name,project:projectId(name),max_calls:LIMIT,request:requestFor(name),
  source_commit:source,image_digest:ref.split('@')[1],run_id,expires};
 Object.assign(armed.runtime.vars,{RUNTIME_ENABLED:'true',ENGINE_INFERENCE_ENABLED:'true',AI_PROJECT:g.project,AI_MAX_CALLS:String(LIMIT),AI_EXPIRES_AT:new Date(expires).toISOString(),ENGINE_REJECTED_CAPTURE:'private-experiment',ENGINE_DEFERRED_NARRATIVE:'true'});
 armed.runtime.ai={binding:'AI'};armed.operator.vars.FULL_STRUCTURE_GRANT=JSON.stringify(g);armed.operator.triggers.crons=['* * * * *'];
 return{disabled,armed,g};
}
function generate(name,expires,id){
 const r=load('registry');assert.equal(r.source_commit,process.env.GITHUB_SHA);
 const result=configs(JSON.parse(readFileSync(folder+'wrangler.template.json')),JSON.parse(readFileSync(folder+'wrangler.edit-operator.template.json')),r.ref,r.source_commit,name,id,expires);
 for(const [mode,cs] of Object.entries({disabled:result.disabled,armed:result.armed}))for(const [kind,c] of Object.entries(cs))
  writeFileSync(folder+'wrangler.structure-'+kind+'-'+mode+'.json',JSON.stringify(c,null,2));
 save('grant',result.g);return result.g;
}
async function unused(name=null){
 const n=await query('SELECT COUNT(*) AS n FROM buffalo_stage3b8r1_receipts WHERE '+(name?'probe_id=?':'probe_id LIKE ?')+' OR status=?',[name?probeId(name):PREFIX+'%','CLAIMED']);
 assert.equal(n[0].n,0,'STRUCTURE_ALREADY_CLAIMED_OR_OTHER_ACTIVE');
}
async function zeroContainers(){
 const apps=await api('/containers/applications');assert.equal((await api('/containers/usage')).usage?.instances,0);
 for(const a of apps){assert.equal(a.health?.instances?.active,0);assert.equal(a.health?.instances?.starting,0);assert.deepEqual(await api('/containers/applications/'+a.id+'/instances-v2?state=active&per_page=100'),[])}
 return apps;
}
async function privateCheck(name,armed,hasSecret=armed){
 const [sub,schedules,settings,secrets]=await Promise.all(['subdomain','schedules','settings','secrets'].map(k=>api('/workers/scripts/'+name+'/'+k)));
 assert.equal(sub.enabled,false);assert.equal(sub.previews_enabled,false);
 const bindings=settings.bindings,value=k=>bindings.find(b=>b.name===k)?.text;
 if(name===APP){
  assert.equal(value('RUNTIME_ENABLED'),String(armed));assert.equal(value('ENGINE_INFERENCE_ENABLED'),String(armed));
  assert.equal(bindings.some(b=>b.name==='AI'),armed);
  if(armed){const g=load('grant');assert.equal(value('AI_PROJECT'),g.project);assert.equal(value('AI_MAX_CALLS'),String(LIMIT));assert.equal(value('AI_EXPIRES_AT'),new Date(g.expires).toISOString());assert.equal(value('ENGINE_REJECTED_CAPTURE'),'private-experiment');assert.equal(value('ENGINE_DEFERRED_NARRATIVE'),'true')}
  else for(const k of ['AI_PROJECT','AI_MAX_CALLS','AI_EXPIRES_AT','ENGINE_REJECTED_CAPTURE','ENGINE_DEFERRED_NARRATIVE'])assert(!bindings.some(b=>b.name===k));
 }else assert.equal(value('FULL_STRUCTURE_GRANT'),armed?JSON.stringify(load('grant')):'null');
 assert.equal(secrets.length,hasSecret?1:0);if(hasSecret)assert.equal(secrets[0].name,'APP_AUTH_KEY');
 assert.equal(schedules.schedules.length,armed&&name===OP?1:0);
}
async function cleanCheck(hasSecret=false){
 await zeroContainers();const workers=await api('/workers/scripts');
 for(const n of [APP,OP])if(workers.some(w=>w.id===n||w.name===n))await privateCheck(n,false,hasSecret);
}
async function waitClean(hasSecret,ms){
 const deadline=Date.now()+ms;
 for(;;){try{await cleanCheck(hasSecret);return}catch(e){if(Date.now()>=deadline)throw e;await sleep(5000)}}
}
// Offline grading of the archived receipts; no Cloudflare access needed.
// OK when the narrative step succeeded, MISSING when the model came back
// without it, NOT_REACHED when the model step itself did not succeed.
// Per test: how many replicates returned a model and passed, and how often
// each failure type appeared across them.
function byTest(cases){
 return tests.map(t=>{
  const runs=cases.filter(c=>c.test===t.name),failures={};
  for(const c of runs)for(const f of c.failures??[])failures[f.type]=(failures[f.type]??0)+1;
  return {test:t.name,replicates:runs.length,models_returned:runs.filter(c=>c.status===MODEL_RETURNED).length,passed:runs.filter(c=>c.passed).length,failures};
 });
}
export function narrativeOutcome(x){
 const steps=x.inferences??[],model=steps.find(r=>r.step==='model'),narrative=steps.find(r=>r.step==='narrative');
 if(!model||model.status!=='OK')return 'NOT_REACHED';
 return narrative?.status==='OK'?'OK':'MISSING';
}
export function grade(receipts){
 const cases=CASES.map((name,i)=>{
  const x=receipts[name]??{case_name:name,status:'NOT_OBSERVED'};
  const test=caseTest(name);
  const failures=x.status===MODEL_RETURNED?evaluate({model:x.model},test.expectations):null;
  return {name,test:test.name,status:x.status,failure_stage:x.failure_stage,failure_code:x.failure_code,engine_error:x.engine_error,
   calls:x.inferences?.length??0,finish_reasons:(x.inferences??[]).map(r=>r.finish_reason),receipts_valid:(x.inferences??[]).every(validReceipt),
   container_stopped:x.container_stopped,passed:failures!==null&&failures.length===0,failures,
   steps:(x.inferences??[]).map(r=>({step:r.step??null,status:r.status,finish_reason:r.finish_reason??null,completion_tokens:r.usage?.completion_tokens??null})),
   narrative:narrativeOutcome(x),explanation_present:x.explanation_present,title_present:x.title_present,
   // Short excerpts for diagnosis; the full bounded text stays in the private D1 ledger.
   rejected:(x.rejected_captures??[]).map(c=>({attempt:c.attempt,finish_reason:c.finish_reason,unavailable:c.unavailable,
    fields:Object.fromEntries(Object.entries(c.fields??{}).map(([k,f])=>[k,{length:f.length,sha256:f.sha256,head:f.text.slice(0,600),tail:f.text.slice(-600)}]))}))};
 });
 const infrastructure=cases.every(c=>[MODEL_RETURNED,NO_MODEL].includes(c.status)&&c.container_stopped&&c.receipts_valid&&c.calls<=LIMIT);
 return {mode:'native_workers_ai_binding',engine:'quantitative',category:'structureConformance',cases,
  models_returned:cases.filter(c=>c.status===MODEL_RETURNED).length,passed:cases.filter(c=>c.passed).length,total:cases.length,
  total_calls:cases.reduce((s,c)=>s+c.calls,0),narratives:cases.filter(c=>c.narrative==='OK').length,
  group:GROUP,replicates:REPLICATES,tests:byTest(cases),infrastructure_complete:infrastructure};
}
async function main(){
 const [phase,name]=process.argv.slice(2);
 if(phase==='cases'){console.log(CASES.join(' '));return;}
 if(phase==='summary'){
  const receipts=Object.fromEntries(CASES.map(n=>{try{return [n,load(n)]}catch{return [n,undefined]}}));
  const report=grade(receipts);save('summary',report);console.log('FULL_REMOTE_STRUCTURE_CONFORMANCE '+JSON.stringify({passed:report.passed,models_returned:report.models_returned,total:report.total,total_calls:report.total_calls,infrastructure_complete:report.infrastructure_complete,tests:report.tests.map(t=>[t.test,t.passed+'/'+t.replicates])}));
  // A failed grade is a measured result; only incomplete infrastructure fails the job.
  assert(report.infrastructure_complete,'STRUCTURE_RUN_INFRASTRUCTURE_INCOMPLETE');return;
 }
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,ACCOUNT);assert(process.env.CLOUDFLARE_API_TOKEN);
 if(phase==='preflight'){
  const apps=await zeroContainers();await unused();const workers=await api('/workers/scripts');
  assert(!workers.some(w=>[APP,OP].includes(w.id??w.name))&&!apps.some(a=>a.name===APP),'STRUCTURE_RESOURCES_ALREADY_EXIST');
  save('preflight',{status:'UNUSED_AND_ZERO_ACTIVE'});
 }else if(phase==='configs')generate(CASES[0],0,randomUUID());
 else if(phase==='arm'){
  assert(CASES.includes(name));await unused(name);await waitClean(true,120000);
  const g=generate(name,Date.now()+10*60000,randomUUID());assert(validGrant(g));
 }else if(phase==='check-runtime-armed'){
  const g=load('grant');assert(validGrant(g));await unused(g.case_name);await zeroContainers();await privateCheck(APP,true);await privateCheck(OP,false,true);
 }else if(phase==='observe'){
  const g=load('grant');
  while(Date.now()<g.expires+120000){
   const rows=await query('SELECT run_id,status,receipt_json FROM buffalo_stage3b8r1_receipts WHERE probe_id=?',[probeId(g.case_name)]);
   if(rows.length===1&&rows[0].status!=='CLAIMED'){
    const x=JSON.parse(rows[0].receipt_json);assert.equal(x.probe_id,probeId(g.case_name));assert.equal(x.run_id,g.run_id);
    assert.equal(rows[0].run_id,g.run_id);assert.equal(x.status,rows[0].status);assert.deepEqual(x.approval,g);
    save(g.case_name,x);console.log('FULL_REMOTE_STRUCTURE_MEASURED '+g.case_name+' '+x.status);
    // Stop uncertainty is an infrastructure failure: do not arm further cases.
    assert(x.container_stopped||x.failure_stage==='FRESH_PROJECT','STOP_UNCONFIRMED');
    return;
   }
   await sleep(10000);
  }
  throw Error('STRUCTURE_NO_TERMINAL_RECEIPT_NO_RETRY');
 }else if(phase==='between')await waitClean(true,120000);
 else if(phase==='remove-secrets'){
  const workers=await api('/workers/scripts');for(const n of [OP,APP]){
   if(!workers.some(w=>w.id===n||w.name===n))continue;
   const secrets=await api('/workers/scripts/'+n+'/secrets');
   if(secrets.some(s=>s.name==='APP_AUTH_KEY'))await api('/workers/scripts/'+n+'/secrets/APP_AUTH_KEY','DELETE');
  }
 }else if(phase==='cleanup'){
  await waitClean(false,CLEANUP_WAIT_MS);save('cleanup',{status:'ZERO_ACTIVE_AND_DISABLED_NO_AI_OR_SECRETS'});
 }else throw Error('UNKNOWN_PHASE');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1});
