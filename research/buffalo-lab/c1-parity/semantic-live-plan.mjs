// Offline protocol preparation only. No transport, credential or dispatch API.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {GEMMA} from '../../../infra/private-merlin/gemma-response.mjs';
import {ENGINE_MAX_TOKENS} from '../../../infra/full-runtime/engine-protocol.mjs';
import {SOURCE,CONTRACT,ARMS,prepareAcceptedCase,matchedSingleCallWires,verifyCaptureReceipt} from './semantic-packets.mjs';
import {RUBRIC} from './intervention-families.mjs';
export const CAPTURE_RUN=46182918429;
export const CAPTURE_HEAD='cebba5bf151d1c12eb449d42c0155988b6e078bf';
export const PINS=Object.freeze([["A",15277399617,"4fedfedfeae839de8f8c4f44ed50c75f6051dec1e6866a41ef322433b138020a","194feb182d73101b250629626c9fce12c71b86cd39661a9b1d6bf701240e495b"],["B",15278655996,"1780290676ef06629629b0419e044f540e4c0e59b83a9ffaf308a857ee9e862d","36c6c0d5e5a580864d14b0ac2d5d6c67f46c31e081dd6a5a13b23c4b5b7e9c40"],["C",15278064791,"af7ad4c338e4210e55bcde3616239b2993af21330852395e15edcd4b49171952","3b47e96d833bb7de82c26ff0985d8c7c8ef732182e8d2cac2f3518a2eea6db81"],["D",15278570578,"6e534b9b0770eb3d14eef1cc821781eb1b705928c0be4551453631c5425effa0","2c09c68ae5e42748d947eff89d7631ba64995aa35534873675f6cea3d33c810a"],["E",15278980085,"95f47e11111288ccb2905bd01894bb0904fd23fd1b64ff41302cb6fd3e4f2223","a8403499206c03b7b95664889ceeb214d4e23b8874b918607f2b4f57af7db05c"],["F",15278566250,"f844e0aaf466104db65e4df08f0023810aa3e9195b5a38585b59be15bf54df68","24d49643f729e28449b6464ac61a5db34b4e7b5f51ba0e56cd833e99ec8670a6"]].map(([caseId,artifact,archive_sha256,evidence_sha256])=>Object.freeze({caseId,artifact,archive_sha256,evidence_sha256})));
export const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const bytes=x=>Buffer.byteLength(JSON.stringify(x),'utf8');
export const POLICY=Object.freeze({
 contract:'BUFFALO_COMPARATIVE_LIVE_PLAN_V1',execution:'DISABLED',model:GEMMA,thinking:false,
 planner_max_output:2048,engine_max_output:ENGINE_MAX_TOKENS,max_wire_bytes:131072,
 repetitions:1,parallelism:1,retries:0,pilot_max_calls:16,total_max_calls:48,
 // Historical C4 planning prices only, not verified current billing.
 historical_price_usd_per_million:{input:0.1,output:0.3},
 authorization:'Separate explicit user authorization of exact plan digest, model, pilot call ceiling and USD hard budget; later authorization for remaining phase.',
 guided:'Actual planner responses, constrained guided sequence. No replacement with scripted responses. A deviation is a retained route failure. Recovery depends on actual ILE flag; if not requested, retain output and flag unequal evidence exposure.',
 stopping:'Reserve durable attempt before any dispatch; no retry after timeout, missing receipt, non-stop finish, context or schema rejection. Stop on ambiguous transport or unknown spend. Never truncate or silently replace evidence. No remaining phase until separate gate review and approval.',
 analysis:'Report all 18 planned slots, including missing/failed/incomplete arms. No imputation or complete-case-only performance claim. Compare B/C with identical evidence; A vs B is a route contrast with unequal call count, output ceilings and potentially evidence exposure. One repetition; exploratory only.'
});
const phases=[{phase:'pilot',cases:['A','E']},{phase:'remaining',cases:['B','C','D','F']}];
// Fixed interleaving across arms/cases. No response-dependent scheduling.
export function schedule(){
 const rows=[];
 for(const {phase,cases} of phases)for(const [i,caseId] of cases.entries()){
  const rotate=(i+(phase==='remaining'?2:0))%ARMS.length;
  for(let j=0;j<ARMS.length;j++){
   const arm=ARMS[(j+rotate)%ARMS.length],guided=arm==='merlin_guided';
   rows.push({id:'4C2B-'+caseId+'-'+arm+'-r1',phase,caseId,arm,repeat:1,max_calls:guided?6:1,max_completion_tokens_total:guided?4*POLICY.planner_max_output+2*POLICY.engine_max_output:POLICY.engine_max_output,status:'NOT_AUTHORIZED'});
  }
 }
 assert.equal(new Set(rows.map(r=>r.id)).size,18);
 assert.equal(rows.filter(r=>r.phase==='pilot').reduce((n,r)=>n+r.max_calls,0),16);
 assert.equal(rows.reduce((n,r)=>n+r.max_calls,0),48);
 return rows;
}
export function checkWire(wire,nested){
 assert(wire&&Array.isArray(wire.messages)&&wire.messages.length>0);
 assert.equal(wire.max_completion_tokens,nested?POLICY.engine_max_output:POLICY.planner_max_output);
 assert.equal(wire.stream,false);assert.deepEqual(wire.chat_template_kwargs,{enable_thinking:false});
 assert(bytes(wire)<=POLICY.max_wire_bytes,'WIRE_BYTES_LIMIT');
 if(nested){assert.equal(wire.response_format?.type,'json_schema');assert(!wire.tools?.length);}
 else assert(!wire.response_format);
}
// Checks actual returned planner action. Tool sequence is guided, not autonomous.
// No forced tool outputs, no retries or repair turns on mismatch.
export function validateGuidedPlanner(response,step,p){
 assert(Number.isInteger(step)&&step>=0&&step<=3);
 assert.equal(response?.choices?.length,1);
 const c=response.choices[0],m=c.message;assert.equal(m.role,'assistant');
 if(step===3){assert.equal(c.finish_reason,'stop');assert(typeof m.content==='string'&&m.content.trim()&&!m.tool_calls?.length);return;}
 assert.equal(c.finish_reason,'tool_calls');assert.equal(m.tool_calls?.length,1);
 const expected=[['get_run_info',{}],['get_variable_data',{runIds:p.ids,variableNames:p.names,detailed:false}],['discuss_model_across_runs',{prompt:p.question,difficulty:'normal',runName:p.ids[1],parameters:{runIds:p.ids}}]][step];
 const call=m.tool_calls[0];assert.equal(call.type,'function');assert(typeof call.id==='string'&&call.id.length>0);assert.equal(call.function.name,expected[0]);assert.deepEqual(JSON.parse(call.function.arguments),expected[1]);
}
export async function verifyAcceptedCapture(families,capture,pin){
 const p=await prepareAcceptedCase(families,pin.caseId);
 assert.equal(capture.contract,CONTRACT);assert.equal(capture.status,'PASS');assert.equal(capture.origin,'controlled_fixture');
 assert.equal(capture.live_provider_calls,0);assert.equal(capture.semantic_accuracy,'not_measured');assert.deepEqual(capture.source,SOURCE);
 assert.equal(capture.caseId,pin.caseId);assert.equal(capture.evidence_sha256,pin.evidence_sha256);assert.equal(p.evidence_sha256,pin.evidence_sha256);
 for(const [k,v] of [['manifest',p.manifest],['behavior',p.behavior],['feedback',p.feedbacks],['reference',p.reference],['question',p.question]])assert.deepEqual(capture[k],v);
 assert.equal(capture.calls.length,6);assert.equal(capture.receipts.length,6);
 const schema=capture.calls[4].wire.response_format.json_schema;
 const nestedIds=[];
 for(const [i,call] of capture.calls.entries()){
  const nested=i===3||i===4;assert.equal(call.model,GEMMA);checkWire(call.wire,nested);
  assert.equal(call.receipt_verification,verifyCaptureReceipt(capture.receipts[i],call,{nested,schema}));
  if(nested){
   nestedIds.push(capture.receipts[i].invocation_id);
   const user=call.wire.messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');
   assert(user.includes(JSON.stringify(p.manifest))&&user.includes(JSON.stringify(p.behavior))&&user.includes(RUBRIC.question));
   assert(!user.includes('BUFFALO_INTERVENTION_REFERENCE_V1'));
   if(i===4)assert(user.includes(JSON.stringify(p.feedbacks,null,2)));else assert(!user.includes('"feedbackLoops"'));
  }
 }
 assert.equal(new Set(nestedIds).size,2);
 for(const [step,i] of [0,1,2,5].entries())validateGuidedPlanner(capture.calls[i].response,step,p);
 assert.deepEqual(capture.requests.map(m=>m.type),['get_run_info','get_variable_data','feedback_request']);
 assert.deepEqual(capture.requests[1].runIds,p.ids);assert.deepEqual(capture.requests[1].variableNames,p.names);assert.deepEqual(capture.requests[2].runIds,p.ids);
 const candidates=matchedSingleCallWires(capture.calls[4].wire);
 assert.deepEqual(Object.keys(capture.candidates).sort(),Object.keys(candidates).sort());
 for(const [arm,wire] of Object.entries(candidates)){
  const c=capture.candidates[arm];checkWire(wire,true);assert.equal(c.status,'NOT_DISPATCHED');assert.deepEqual(c.wire,wire);assert.equal(c.wire_sha256,sha(wire));
 }
 return {caseId:p.caseId,evidence_sha256:p.evidence_sha256,question:p.question,ids:p.ids,names:p.names,
  reference:p.reference,manifest:p.manifest,behavior:p.behavior,feedbacks:p.feedbacks,
  guided_template_sha256:capture.calls[0].wire_sha256,
  candidates:Object.fromEntries(Object.entries(candidates).map(([arm,wire])=>[arm,{wire,wire_sha256:sha(wire),bytes:bytes(wire)}]))};
}
export function makeLedger(prepared){
 assert.deepEqual(prepared.map(p=>p.caseId),PINS.map(p=>p.caseId));
 for(const p of prepared)assert.equal(p.evidence_sha256,PINS.find(x=>x.caseId===p.caseId).evidence_sha256);
 const rows=schedule().map(r=>{
  const p=prepared.find(x=>x.caseId===r.caseId),guided=r.arm==='merlin_guided';
  return {...r,evidence_sha256:p.evidence_sha256,...(guided?{route_template_sha256:p.guided_template_sha256,request_hashes:'DYNAMIC_RESERVE_BEFORE_EACH_CALL'}:{wire_sha256:p.candidates[r.arm].wire_sha256,wire_bytes:p.candidates[r.arm].bytes})};
 });
 const plan={policy:POLICY,source:SOURCE,capture_run:CAPTURE_RUN,capture_head:CAPTURE_HEAD,captures:PINS,question:RUBRIC.question,rows};
 return {...plan,plan_sha256:sha(plan),execution:'DISABLED',authorization:null,attempts:[],live_provider_calls:0,
  // This is an output-token ceiling, not a price or context-window guarantee.
  max_completion_tokens_total:rows.reduce((n,r)=>n+r.max_completion_tokens_total,0),
  pilot_max_completion_tokens:rows.filter(r=>r.phase==='pilot').reduce((n,r)=>n+r.max_completion_tokens_total,0)};
}
