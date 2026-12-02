import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createDiscussModelAcrossRunsTool} from '../../../agent/tools/builtin/discussModelAcrossRuns.js';
import {invokeFullAnalysisTool,FULL_SAVED_RUN_ALIASES} from '../../../agent/tools/builtin/fullSavedRunAliases.js';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {prepareFullReview,lintFullReview} from './full-review-evidence.mjs';

export const ALIAS_ARCHIVE_SHA='e06ba85bbf9230077f39866e22647c24e391c45e079f5eccd4a7a3ec80af8df5';
export async function auditAliasRun(input,zip){
 assert.equal(createHash('sha256').update(readFileSync(zip)).digest('hex'),ALIAS_ARCHIVE_SHA);
 const report=JSON.parse(execFileSync('unzip',['-p',zip,'bound-pilot-report.json'],{maxBuffer:32*1024*1024}));
 const {ledger,cases}=await loadFullPilotInputs(input,{aliases:true});
 const packet=prepareFullReview(report,ledger,cases);
 assert.equal(report.status,'FAIL');
 const e=packet.cases.find(c=>c.caseId==='E'),a=packet.cases.find(c=>c.caseId==='A');
 assert.equal(e.session_status,'FAILED');assert.equal(a.session_status,'VERIFIED');
 const session={context:{savedRunIdentity:FULL_SAVED_RUN_ALIASES}};
 // Use the native declaration and the same pre-handler entry point as the runtime.
 const declaration=createDiscussModelAcrossRunsTool(null,null,null,null);
 let invoked=0;
 const tool={...declaration,handler:async input=>{invoked++;return {isError:false,input};}};
 const calls=report.ledger.attempts.filter(t=>t.slot==='G2-FULL-E'&&t.kind==='planner'&&t.status==='RETURNED')
  .flatMap(t=>JSON.parse(t.response).choices[0].message.tool_calls??[]).filter(t=>t.function.name==='discuss_model_across_runs');
 assert.equal(calls.length,6);
 const rejected=[];
 for(const call of calls){
  const args=JSON.parse(call.function.arguments);
  const result=await invokeFullAnalysisTool(session,call.function.name,tool,args);
  assert.equal(result.isError,true);assert.equal(invoked,0);
  const diagnostic=JSON.parse(result.content[0].text);
  assert(diagnostic.errors.some(i=>i.path==='prompt'));
  assert.equal(diagnostic.errors.some(i=>i.path==='runName'),args.runName==='Intervention');
  rejected.push({call_id:call.id,arguments:args,diagnostic});
 }
 const good={...rejected[0].arguments,prompt:rejected[0].arguments.parameters.problemStatement,runName:'intervention'};
 assert.equal((await invokeFullAnalysisTool(session,'discuss_model_across_runs',tool,good)).isError,false);
 assert.equal(invoked,1);
 const quotes={Merlin:'The time-series behavior for all key stocks (e.g., **Inventory**, **Workers**) and flows (e.g., **producing**, **hiring or firing**) is identical across both runs.',
  nested_engine:'The trajectories, the shifting dominance of feedback processes, and the activity levels appear identical in both scenarios.'};
 const annotations=a.review.outputs.map(o=>{
  const quote=quotes[o.actor],start=o.text.indexOf(quote);
  assert(start>=0&&o.text.indexOf(quote,start+1)===-1);
  return {caseId:'A',output_id:o.id,start,end:start+quote.length,quote,kind:'identical_trajectory',variable:'inventory'};
 });
 const lint=lintFullReview(packet,annotations);
 assert.equal(lint.results.length,2);
 for(const row of lint.results){
  assert.equal(row.execution_evidence,'FULL_GRID_PAIR_NOT_ESTABLISHED');
  assert.equal(row.reference_verdict.status,'contradicted');
  assert.deepEqual(row.reference_verdict.observed,{variable:'inventory',samples:961,min_delta:10,max_delta:10,max_abs_delta:10,tolerance:0});
 }
 return {contract:'BUFFALO_FULL_ALIAS_ARCHIVED_REGRESSION_V1',source_run:46774542754,source_sha256:ALIAS_ARCHIVE_SHA,
  rejected,valid_control:{handler_invocations:invoked,provider_calls:0},lint,live_provider_calls:0,new_simulations:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,5,'INPUT_DIR ALIAS_ZIP OUTPUT_JSON');
 const r=await auditAliasRun(process.argv[2],process.argv[3]);
 writeFileSync(process.argv[4],JSON.stringify(r,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({rejected:r.rejected.length,valid_control:r.valid_control,lint:r.lint.results.map(x=>[x.execution_evidence,x.reference_verdict.status]),live_provider_calls:0}));
}
