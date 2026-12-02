// Research host-side reservation core. Fixture mode only; deliberately no live transport.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {rollbackAndThrow} from './sqlite-rollback.mjs';
import {createHash} from 'node:crypto';
import {Validator} from '@cfworker/json-schema';
import {POLICY,sha,schedule,checkWire,validateGuidedPlanner} from './semantic-live-plan.mjs';
import {verifyPlannerHistory,verifyFrozenPlannerWire,verifyDynamicPlannerWire} from './dispatch-history.mjs';
import {performance} from 'node:perf_hooks';
import {QUOTE,quotedReserve,quotedUsage} from './commercial-contract.mjs';
import {verifyDurableSlot} from './durable-reconciliation.mjs';
import {RUBRIC} from './intervention-families.mjs';
import {comparisonHash} from '../../../agent/tools/builtin/c1ParityComparison.js';
import {acceptedGemmaModel} from '../../../infra/private-merlin/gemma-response.mjs';
import {fullPilotLedgerForHash,verifyFullPilotLedger} from './full-pilot-plan.mjs';
import {fullOfferedTools,validateFullPlanner,verifyFullPlannerHistory,verifyFullEngineTurn} from './full-saved-runs.mjs';
export const PLAN_HASH='5c7062ba3f38771870a36b7c2aecec9867a4e9f1ed5ba49b5470035e76eebfa3';
export const FIXTURE_TARIFF=Object.freeze({origin:'synthetic_historical_not_current_billing',max_input_tokens:256000,input_nano_usd_per_token:100,output_nano_usd_per_token:300});
const exact=(a,b)=>assert.deepEqual(a,b);
const hashText=s=>createHash('sha256').update(s).digest('hex');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const json=JSON.stringify;
export function verifyDisabledLedger(l){
 const {plan_sha256,execution,authorization,attempts,live_provider_calls,max_completion_tokens_total,pilot_max_completion_tokens,...plan}=l;
 assert.equal(plan_sha256,PLAN_HASH);assert.equal(sha(plan),PLAN_HASH);assert.equal(execution,'DISABLED');assert.equal(authorization,null);exact(attempts,[]);assert.equal(live_provider_calls,0);
 exact(plan.policy,POLICY);assert.equal(plan.rows.length,18);
 assert.equal(max_completion_tokens_total,245760);assert.equal(pilot_max_completion_tokens,81920);
 exact(plan.rows.map(({evidence_sha256,route_template_sha256,request_hashes,wire_sha256,wire_bytes,...row})=>row),schedule());
 return structuredClone(plan.rows);
}
export function verifyPilotLedger(ledger){
 return fullPilotLedgerForHash(ledger?.plan_sha256)?verifyFullPilotLedger(ledger):verifyDisabledLedger(ledger);
}
export function fixtureAuthorization(budgetNano=500000000,planHash=PLAN_HASH){
 assert(integer(budgetNano)&&budgetNano>0);
 return {mode:'CONTROLLED_FIXTURE_ONLY',plan_sha256:planHash,model:POLICY.model,phase:'pilot',max_calls:16,budget_nano_usd:budgetNano,tariff:FIXTURE_TARIFF};
}
const charge=(input,output)=>input*FIXTURE_TARIFF.input_nano_usd_per_token+output*FIXTURE_TARIFF.output_nano_usd_per_token;
const cap=wire=>charge(FIXTURE_TARIFF.max_input_tokens,wire.max_completion_tokens);
export function validateResponse(raw,wire,nested,{native=false,full=false}={}){
 const r=JSON.parse(raw),c=r?.choices?.[0],m=c?.message,u=r?.usage;
 assert(acceptedGemmaModel(r?.model),'MODEL_IDENTITY');
 assert(r.choices.length===1&&m?.role==='assistant'&&!m.refusal&&!m.function_call,'RESPONSE_SHAPE');
 assert(integer(u?.prompt_tokens)&&u.prompt_tokens>0&&u.prompt_tokens<=FIXTURE_TARIFF.max_input_tokens,'INPUT_USAGE_UNKNOWN_OR_OVER_CAP');
 assert(integer(u?.completion_tokens)&&u.completion_tokens>0&&u.completion_tokens<=wire.max_completion_tokens,'OUTPUT_USAGE_UNKNOWN_OR_OVER_CAP');
 assert(integer(u.total_tokens)&&u.total_tokens===u.prompt_tokens+u.completion_tokens,'TOTAL_USAGE_UNKNOWN');
 // Fixture charge basis is only prompt/completion; unknown separate billable
 // usage is not accepted. A real tariff/accounting adapter is still required.
 if(native)quotedUsage(u,wire,'NATIVE_BINDING');
 else assert(Object.keys(u).every(k=>['prompt_tokens','completion_tokens','total_tokens'].includes(k)),'UNSUPPORTED_USAGE_FIELDS');
 let parsed=null;
 if(nested){
  assert.equal(c.finish_reason,'stop');assert(!m.tool_calls?.length);
  assert(typeof m.content==='string'&&m.content.trim());
  parsed=JSON.parse(m.content);assert(new Validator(wire.response_format.json_schema,'2020-12').validate(parsed).valid,'SCHEMA_REJECTED');
  if(!full)assert(typeof parsed.response==='string'&&parsed.response.trim()&&typeof parsed.feedbackInformationRequired==='boolean','ILE_EMPTY_OR_INVALID');
 }else assert(['stop','tool_calls'].includes(c.finish_reason),'NON_STOP_FINISH');
 return {r,parsed,charge:charge(u.prompt_tokens,u.completion_tokens)};
}
export class FixtureDispatchGuard{
 #db;#rows;#auth;#templates;#dynamicPlannerIds;#requireSessionSeal;#admission;#full;#comparisonArm;#active=false;#persistenceFailed=false;
 constructor(path,ledger,authorization,{templates=null,dynamicPlannerIds=false,requireSessionSeal=false,admission=null}={}){
  this.#rows=verifyPilotLedger(ledger);const full=fullPilotLedgerForHash(ledger.plan_sha256);this.#full=!!full;this.#comparisonArm=full?.comparison_arm??null;
  if(admission!==null){assert(requireSessionSeal&&dynamicPlannerIds&&templates!==null,'BROKER_REQUIRES_STRICT_SESSION');assert(/^[a-f0-9]{64}$/.test(admission.digest)&&Number.isSafeInteger(admission.max_calls)&&admission.max_calls>=1&&admission.max_calls<=16&&Number.isSafeInteger(admission.not_before_ms)&&Number.isSafeInteger(admission.expires_ms)&&admission.not_before_ms<admission.expires_ms,'BROKER_ADMISSION_SHAPE');if(!this.#full)assert(Object.values(templates).every(c=>c.length===6),'BROKER_REQUIRES_FULL_ROUTE_TEMPLATES');}
  if(full){assert(admission?.billing===QUOTE.contract,'FULL_PILOT_REQUIRES_BROKER');exact(templates,full);}
  if(admission?.billing!==undefined)assert.equal(admission.billing,QUOTE.contract,'BROKER_QUOTE_MODE');
  this.#admission=structuredClone(admission);
  assert(typeof requireSessionSeal==='boolean'&&(!requireSessionSeal||dynamicPlannerIds),'SESSION_SEAL_REQUIRES_DYNAMIC');this.#requireSessionSeal=requireSessionSeal;
  assert(typeof dynamicPlannerIds==='boolean'&&(!dynamicPlannerIds||templates!==null),'DYNAMIC_REQUIRES_TEMPLATES');this.#dynamicPlannerIds=dynamicPlannerIds;
  exact(authorization,fixtureAuthorization(authorization?.budget_nano_usd,ledger.plan_sha256));
  this.#auth=structuredClone(authorization);this.#templates=structuredClone(templates);
  if(templates!==null&&!this.#full){assert.deepEqual(Object.keys(templates).sort(),['A','E']);for(const [caseId,calls] of Object.entries(templates)){assert([5,6].includes(calls.length),'FROZEN_VARIANT_LENGTH');const row=this.#rows.find(r=>r.caseId===caseId&&r.arm==='merlin_guided');assert.equal(sha(calls[0].wire),row.route_template_sha256);}}
  this.#db=new DatabaseSync(path);
  this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK(id=1), auth TEXT NOT NULL, halted TEXT); CREATE TABLE IF NOT EXISTS slots (id TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT); CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, slot TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, request TEXT NOT NULL, request_sha TEXT NOT NULL, reserved INTEGER NOT NULL, charged INTEGER, started TEXT NOT NULL, ended TEXT, response TEXT, response_sha TEXT, error TEXT, UNIQUE(slot,seq)); CREATE TABLE IF NOT EXISTS guard_config (id INTEGER PRIMARY KEY CHECK(id=1), template_sha TEXT NOT NULL); CREATE TABLE IF NOT EXISTS preflight_rejections (id INTEGER PRIMARY KEY, slot TEXT NOT NULL, kind TEXT NOT NULL, request TEXT, request_sha TEXT, error TEXT NOT NULL, at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS attempt_history (attempt TEXT PRIMARY KEY, evidence TEXT NOT NULL);');
  if(requireSessionSeal)this.#db.exec('CREATE TABLE IF NOT EXISTS session_seals (slot TEXT PRIMARY KEY, session TEXT NOT NULL UNIQUE, status TEXT NOT NULL, reason TEXT);');
  if(this.#admission?.billing===QUOTE.contract)this.#db.exec('CREATE TABLE IF NOT EXISTS reconciled_attempts (attempt_id TEXT PRIMARY KEY, slot TEXT NOT NULL, evidence TEXT NOT NULL, evidence_sha256 TEXT NOT NULL); CREATE TABLE IF NOT EXISTS slot_reconciliations (slot TEXT PRIMARY KEY, session TEXT, evidence TEXT NOT NULL, evidence_sha256 TEXT NOT NULL);');
  try{this.#tx(()=>{
   const existing=this.#db.prepare('SELECT * FROM meta WHERE id=1').get();
   if(!existing){this.#db.prepare('INSERT INTO meta VALUES(1,?,NULL)').run(json(this.#auth));for(const row of this.#rows)this.#db.prepare('INSERT INTO slots VALUES(?,?,NULL)').run(row.id,row.phase==='pilot'?'PENDING':'HELD');}
   else exact(JSON.parse(existing.auth),this.#auth);
   const config=this.#db.prepare('SELECT template_sha FROM guard_config WHERE id=1').get(),templateHash=sha(this.#admission?{mode:'CONTROLLED_BROKER_V1',admission:this.#admission,templates:this.#templates}:this.#requireSessionSeal?{mode:'SESSION_SEAL_V1',templates:this.#templates}:this.#dynamicPlannerIds?{mode:'DYNAMIC_PLANNER_IDS_V1',templates:this.#templates}:this.#templates);
   if(config)assert.equal(config.template_sha,templateHash,'GUARD_MODE_MISMATCH');else this.#db.prepare('INSERT INTO guard_config VALUES(1,?)').run(templateHash);
   // A process restart with an outstanding reservation is ambiguous: never retry.
   if(this.#db.prepare("SELECT count(*) n FROM attempts WHERE status='RESERVED'").get().n)this.#halt('UNRESOLVED_RESERVATION_ON_OPEN');
   if(this.#requireSessionSeal&&this.#db.prepare("SELECT count(*) n FROM session_seals WHERE status='PENDING'").get().n)this.#halt('UNSEALED_SESSION_ON_OPEN');
   if(this.#admission?.billing===QUOTE.contract&&this.#db.prepare("SELECT count(*) n FROM slots s WHERE s.status='RETURNED' AND NOT EXISTS (SELECT 1 FROM slot_reconciliations r WHERE r.slot=s.id)").get().n)this.#halt('UNRECONCILED_SLOT_ON_OPEN');
  });}catch(e){this.#db.close();throw e;}
 }
 #tx(fn){this.#db.exec('BEGIN IMMEDIATE');try{const r=fn();this.#db.exec('COMMIT');return r;}catch(e){rollbackAndThrow(this.#db,e);}}
 #checkAdmission(){if(this.#admission){const now=Date.now();assert(now>=this.#admission.not_before_ms&&now<this.#admission.expires_ms,'BROKER_AUTHORIZATION_WINDOW');}}
 #halt(code){this.#db.prepare('UPDATE meta SET halted=coalesce(halted,?) WHERE id=1').run(code);}
 snapshot(){
  const live=this.#admission?.live===true;
  return {mode:live?'LIVE_PILOT':'CONTROLLED_FIXTURE_ONLY',authorization:structuredClone(this.#auth),halted:this.#db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,slots:this.#db.prepare('SELECT * FROM slots ORDER BY rowid').all(),attempts:this.#db.prepare('SELECT * FROM attempts ORDER BY rowid').all(),preflight_rejections:this.#db.prepare('SELECT * FROM preflight_rejections ORDER BY id').all(),attempt_history:this.#db.prepare('SELECT * FROM attempt_history ORDER BY rowid').all(),...(this.#requireSessionSeal?{session_seals:this.#db.prepare('SELECT * FROM session_seals ORDER BY rowid').all()}:{}),...(this.#admission?.billing===QUOTE.contract?{reconciled_attempts:this.#db.prepare('SELECT * FROM reconciled_attempts ORDER BY rowid').all(),slot_reconciliations:this.#db.prepare('SELECT * FROM slot_reconciliations ORDER BY rowid').all()}:{}),...(this.#admission?{broker_admission:structuredClone(this.#admission),...(this.#admission.billing?{accounting_basis:this.#admission.billing,quote:QUOTE}:{})}:{}),live_provider_calls:live?null:0,live_provider_calls_basis:live?'unknown until transport journal reconciliation':'fixture-only adapter; external transport not configured'};
 }
 // Called only by the trusted offline session verifier, not model or tool data.
 failSession(slotId,sessionId,reason){
  assert(this.#requireSessionSeal,'SESSION_SEAL_DISABLED');
  assert(['WS_DISCONNECTED_RESERVED','WS_DISCONNECTED_SETTLED','SESSION_VERIFICATION_FAILED'].includes(reason),'SESSION_FAILURE_REASON');
  this.#tx(()=>{
   const row=this.#db.prepare('SELECT * FROM session_seals WHERE slot=?').get(slotId);
   assert(row&&row.session===sessionId&&row.status==='PENDING','SESSION_FAILURE_IDENTITY');
   this.#db.prepare("UPDATE session_seals SET status='FAILED',reason=? WHERE slot=?").run(reason,slotId);
   this.#halt(reason);
  });
 }
 haltPilot(reason){assert(reason==='HOST_RECONCILIATION_FAILED');this.#tx(()=>this.#halt(reason));}
 #reconcile(slotId,sessionId,evidence){
  const slot=this.#db.prepare('SELECT * FROM slots WHERE id=?').get(slotId);assert.equal(slot?.status,'RETURNED','RECONCILIATION_SLOT_NOT_RETURNED');
  const attempts=this.#db.prepare('SELECT * FROM attempts WHERE slot=? ORDER BY seq').all(slotId);
  const transportEvidence=JSON.parse(this.#db.prepare('SELECT evidence FROM transport_admission WHERE id=1').get().evidence);
  const snapshot={quote_broker:{permit:transportEvidence.permit,transport:transportEvidence.transport},transport_receipts:this.#db.prepare('SELECT * FROM transport_receipts ORDER BY rowid').all(),attempt_history:this.#db.prepare('SELECT * FROM attempt_history ORDER BY rowid').all()};
  const prior=this.#db.prepare('SELECT evidence FROM reconciled_attempts ORDER BY rowid').all().map(r=>JSON.parse(r.evidence));
  const {rows,terminal}=verifyDurableSlot({snapshot,slot,attempts,evidence,sessionId,full:this.#full,offset:prior.filter(r=>r.gateway!==null).length,previousInvocationIds:prior.filter(r=>r.gateway?.channel==='original-engine').map(r=>r.gateway.invocation_id)});
  for(const r of rows){const text=json(r);this.#db.prepare('INSERT INTO reconciled_attempts VALUES(?,?,?,?)').run(r.attempt_id,slotId,text,hashText(text));}
  const text=json({terminal,sessionId,evidence,attempt_ids:rows.map(r=>r.attempt_id)});this.#db.prepare('INSERT INTO slot_reconciliations VALUES(?,?,?,?)').run(slotId,sessionId,text,hashText(text));
 }
 reconcileDirect(slotId){
  assert(this.#admission?.billing===QUOTE.contract&&!this.#active,'DIRECT_RECONCILIATION_DISABLED');
  try{this.#tx(()=>{assert.equal(this.#db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,null,'PILOT_HALTED');assert(!this.#full&&this.#rows.some(r=>r.id===slotId&&r.phase==='pilot'&&r.arm!=='merlin_guided'),'DIRECT_SLOT_IDENTITY');this.#reconcile(slotId,null,null);});}catch(e){this.#tx(()=>this.#halt('HOST_RECONCILIATION_FAILED'));throw e;}
 }
 sealSession(slotId,sessionId,evidence=null){
  assert(this.#requireSessionSeal&&!this.#active,'SESSION_SEAL_DISABLED_OR_BUSY');
  try{this.#tx(()=>{
   assert.equal(this.#db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,null,'PILOT_HALTED');
   const row=this.#db.prepare('SELECT * FROM session_seals WHERE slot=?').get(slotId);
   assert(row&&row.session===sessionId&&row.status==='PENDING','SESSION_SEAL_IDENTITY');
   assert.equal(this.#db.prepare('SELECT status FROM slots WHERE id=?').get(slotId)?.status,'RETURNED','SESSION_SLOT_NOT_RETURNED');
   if(this.#admission?.billing===QUOTE.contract)this.#reconcile(slotId,sessionId,evidence);
   this.#db.prepare("UPDATE session_seals SET status='VERIFIED' WHERE slot=?").run(slotId);
  });}catch(e){if(this.#admission?.billing===QUOTE.contract)this.#tx(()=>{this.#db.prepare("UPDATE session_seals SET status='FAILED',reason='SESSION_VERIFICATION_FAILED' WHERE slot=? AND status='PENDING'").run(slotId);this.#halt('HOST_RECONCILIATION_FAILED');});throw e;}
 }
 assertIdle(){assert(!this.#active,'DISPATCH_BUSY');}
 close(){this.assertIdle();this.#db.close();}
 async dispatch({slotId,kind,wire,context},fixture,{timeoutMs=30000,history=null}={}){
  assert(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=30000,'INVALID_DEADLINE');
  this.assertIdle();assert(!this.#persistenceFailed,'GUARD_PERSISTENCE_FAILED');assert(typeof fixture==='function');
  let row,guided,nested,request,requestHash,bound,reservation;
  try{
  row=this.#rows.find(r=>r.id===slotId);assert(row&&row.phase==='pilot','PHASE_NOT_AUTHORIZED');
  guided=row.arm==='merlin_guided';nested=kind==='engine';
  assert(nested||kind==='planner');assert(this.#full||guided||nested);
  request=json(wire);requestHash=hashText(request);bound=JSON.parse(request);
  checkWire(bound,nested);assert(!request.includes('BUFFALO_INTERVENTION_REFERENCE_V1'),'REFERENCE_LEAK');
  if(this.#full&&!nested)fullOfferedTools(bound,{facts:this.#admission?.live!==true||!!this.#comparisonArm,comparisonArm:this.#comparisonArm,analysisLab:this.#admission?.analysisLab===true});
  if(guided||this.#full){
   assert(context&&context.caseId===row.caseId&&context.evidence_sha256===row.evidence_sha256);
   assert.equal(comparisonHash({manifest:context.manifest,behavior:context.behavior,feedbacks:context.feedbacks}),row.evidence_sha256);
   assert.equal(context.question,RUBRIC.question);
   exact(context.ids,context.manifest.runs.map(r=>r.run_id));exact(context.names,context.manifest.variables);
   context=structuredClone(context);
  }else{assert.equal(requestHash,row.wire_sha256,'FROZEN_WIRE_MISMATCH');assert.equal(Buffer.byteLength(request),row.wire_bytes);}
  reservation=this.#tx(()=>{
   assert.equal(this.#db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,null,'PILOT_HALTED');
   this.#checkAdmission();
   assert.equal(this.#db.prepare("SELECT count(*) n FROM attempts WHERE status='RESERVED'").get().n,0,'OUTSTANDING_RESERVATION');
   if(this.#admission?.billing===QUOTE.contract)assert.equal(this.#db.prepare("SELECT count(*) n FROM slots s WHERE s.status='RETURNED' AND NOT EXISTS (SELECT 1 FROM slot_reconciliations r WHERE r.slot=s.id)").get().n,0,'PREVIOUS_SLOT_UNRECONCILED');
   const next=this.#db.prepare("SELECT id FROM slots WHERE status='PENDING' ORDER BY rowid LIMIT 1").get();
   assert.equal(next?.id,slotId,'SCHEDULE_ORDER');
   const prior=this.#db.prepare('SELECT * FROM attempts WHERE slot=? ORDER BY seq').all(slotId);
   const seq=prior.length+1;assert(seq<=row.max_calls);
   if(this.#requireSessionSeal){
    assert.equal(this.#db.prepare("SELECT count(*) n FROM session_seals WHERE status='PENDING' AND slot<>?").get(slotId).n,0,'PREVIOUS_SESSION_UNSEALED');
    if(guided||this.#full){assert(typeof history?.sessionId==='string'&&/^sess_[a-f0-9]{32}$/.test(history.sessionId),'SESSION_SEAL_IDENTITY');
     const session=this.#db.prepare('SELECT * FROM session_seals WHERE slot=?').get(slotId);
     if(seq===1){assert(!session,'SESSION_ALREADY_EXISTS');this.#db.prepare("INSERT INTO session_seals VALUES(?,?,'PENDING',NULL)").run(slotId,history.sessionId);}
     else assert(session&&session.status==='PENDING'&&session.session===history.sessionId,'SESSION_SEAL_IDENTITY');
    }
   }
   let expected,plannerStep=null;
   if(this.#full){if(nested)verifyFullEngineTurn(prior,this.#comparisonArm,this.#admission?.analysisLab===true);}
   else if(!guided)expected='engine';
   else if(seq<=3){expected='planner';plannerStep=seq-1;}
   else if(seq===4)expected='engine';
   else if(seq===5){const prev=JSON.parse(prior[3].response);expected=JSON.parse(prev.choices[0].message.content).feedbackInformationRequired?'engine':'planner';if(expected==='planner')plannerStep=3;}
   else{assert.equal(prior[4].kind,'engine');expected='planner';plannerStep=3;}
   if(!this.#full)assert.equal(kind,expected,'ROUTE_ORDER');
   if(guided&&seq===1)assert.equal(requestHash,row.route_template_sha256,'GUIDED_INITIAL_TEMPLATE_MISMATCH');
   if(guided&&nested){
    const user=bound.messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');
    assert(user.includes(json(context.manifest))&&user.includes(json(context.behavior))&&user.includes(context.question),'GUIDED_EVIDENCE_MISMATCH');
    if(seq===4)assert(!user.includes('"feedbackLoops"'),'PREMATURE_FEEDBACK');
    else assert(user.includes(JSON.stringify(context.feedbacks,null,2)),'PAIRED_FEEDBACK_MISSING');
   }
   let linked=this.#full&&!nested?verifyFullPlannerHistory(bound,prior,history,context.question):null;
   if(guided&&this.#templates){
    const templates=this.#templates[row.caseId];
    if(seq===5&&!this.#admission)assert.equal(templates.length,expected==='engine'?6:5,'FROZEN_VARIANT_LENGTH_MISMATCH');
    const template=templates[this.#admission&&seq===5&&expected==='planner'?5:seq-1];assert(template,'FROZEN_CALL_TEMPLATE_MISSING');
    if(nested){assert.deepEqual(bound,template.wire,'FROZEN_ENGINE_WIRE_MISMATCH');linked={status:'FROZEN_ENGINE_WIRE_MATCH',wire_sha256:requestHash};}
    else{assert(history&&Array.isArray(history.events),'WS_HISTORY_REQUIRED');const n=verifyPlannerHistory(bound,prior,history.runInfo);linked={status:this.#dynamicPlannerIds?'DYNAMIC_PLANNER_WIRE_MATCH':'FROZEN_PLANNER_WIRE_MATCH',linked_actions:n,...(this.#dynamicPlannerIds?verifyDynamicPlannerWire(bound,template.wire,prior,history.events,history.sessionId):verifyFrozenPlannerWire(bound,template.wire,history.events))};}
   }
   const totals=this.#db.prepare('SELECT count(*) n,coalesce(sum(coalesce(charged,reserved)),0) spend FROM attempts').get(),reserve=this.#admission?.billing===QUOTE.contract?quotedReserve(bound):cap(bound);
   assert(totals.n<this.#auth.max_calls,'CALL_CAP');if(this.#admission)assert(totals.n<this.#admission.max_calls,'BROKER_CALL_CAP');assert(totals.spend+reserve<=this.#auth.budget_nano_usd,'BUDGET_CAP');
   const id=slotId+':'+seq;
   this.#db.prepare('INSERT INTO attempts(id,slot,seq,kind,status,request,request_sha,reserved,started) VALUES(?,?,?,?,?,?,?,?,?)').run(id,slotId,seq,kind,'RESERVED',request,requestHash,reserve,new Date().toISOString());
   if(linked)this.#db.prepare('INSERT INTO attempt_history VALUES(?,?)').run(id,json(linked));
   const latestNested=guided&&plannerStep===3?JSON.parse(JSON.parse(prior.filter(a=>a.kind==='engine').at(-1).response).choices[0].message.content):null;
   return {id,seq,plannerStep,reserve,linked,prior,latestNestedFlag:latestNested?.feedbackInformationRequired??null};
  });
  }catch(e){
   if(this.#templates)this.#tx(()=>{this.#db.prepare('INSERT INTO preflight_rejections(slot,kind,request,request_sha,error,at) VALUES(?,?,?,?,?,?)').run(String(slotId),String(kind),request??null,requestHash??null,String(e.message??e),new Date().toISOString());if(!this.#requireSessionSeal||(!this.#db.prepare("SELECT halted FROM meta WHERE id=1").get().halted&&!String(e.message??e).includes("PREVIOUS_SESSION_UNSEALED")))this.#db.prepare("UPDATE slots SET status='PRE_DISPATCH_REJECTED' WHERE id=? AND status='PENDING'").run(String(slotId));this.#halt('PRE_DISPATCH_REJECTED');});
   throw e;
  }
  this.#active=true;
  let raw=null,timer,transportTask;
  // Only the quote/native path owns a cancellable transport journal. Preserve
  // the historical fixture deadline contract (including noncooperative probes).
  const cancellation=this.#admission?.billing===QUOTE.contract?new AbortController():null;
  try{
   // Host computes hash of exact bytes independently of caller. The fixture
   // receives a string, not a mutable object shared with the reservation.
   const started=performance.now();
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error('HOST_DISPATCH_DEADLINE'));cancellation?.abort();},timeoutMs);});
   transportTask=Promise.resolve().then(()=>{this.#checkAdmission();const packet={model:POLICY.model,request,request_sha256:requestHash,attempt_id:reservation.id};return cancellation?fixture(packet,{signal:cancellation.signal}):fixture(packet);});
   const result=await Promise.race([deadline,transportTask]);
   assert(typeof result==='string','MISSING_RAW_RESPONSE');raw=result;
   assert(performance.now()-started<timeoutMs,'HOST_DISPATCH_DEADLINE');
   const quoteCost=this.#admission?.billing===QUOTE.contract?quotedUsage(JSON.parse(raw).usage,bound,this.#admission?.live===true?'NATIVE_BINDING':'REST'):null;
   const {r,parsed,charge:fixtureCost}=validateResponse(raw,bound,nested,{native:this.#admission?.live===true,full:this.#full});const cost=quoteCost??fixtureCost;assert(cost<=reservation.reserve,'CHARGE_EXCEEDS_RESERVATION');
   if(this.#full&&!nested)validateFullPlanner(r,bound,reservation.prior,{facts:this.#admission?.live!==true||!!this.#comparisonArm,comparisonArm:this.#comparisonArm,analysisLab:this.#admission?.analysisLab===true});
   else if(!nested){validateGuidedPlanner(r,reservation.plannerStep,context);
    if(this.#dynamicPlannerIds&&r.choices[0].message.tool_calls?.length){const id=r.choices[0].message.tool_calls[0].id;const earlier=this.#db.prepare("SELECT response FROM attempts WHERE slot=? AND kind='planner' AND status='RETURNED'").all(slotId);assert(!earlier.some(x=>(JSON.parse(x.response).choices[0].message.tool_calls??[]).some(a=>a.id===id)),'DYNAMIC_ACTION_DUPLICATE');}
   }
   assert(performance.now()-started<timeoutMs,'HOST_DISPATCH_DEADLINE');
   const complete=this.#full?!nested&&r.choices[0].finish_reason==='stop':!guided||reservation.plannerStep===3;
   this.#tx(()=>{
    assert.equal(this.#db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,null,'HALTED_DURING_DISPATCH');
    const updated=this.#db.prepare("UPDATE attempts SET status='RETURNED',charged=?,ended=?,response=?,response_sha=? WHERE id=? AND status='RESERVED'").run(cost,new Date().toISOString(),raw,hashText(raw),reservation.id);assert.equal(updated.changes,1);
    if(complete)this.#db.prepare("UPDATE slots SET status='RETURNED',result=? WHERE id=?").run(json({text:parsed?parsed.response:r.choices[0].message.content,feedbackInformationRequired:parsed?.feedbackInformationRequired??reservation.latestNestedFlag,origin:this.#admission?.live===true?'live_provider_unverified':'controlled_fixture'}),slotId);
   });
   return {status:'RETURNED',attempt_id:reservation.id,parsed,response:r,history:reservation.linked};
  }catch(e){
   try{
    this.#tx(()=>{this.#db.prepare("UPDATE attempts SET status='FAILED_OR_AMBIGUOUS',ended=?,response=?,response_sha=?,error=? WHERE id=? AND status='RESERVED'").run(new Date().toISOString(),raw,raw===null?null:hashText(raw),String(e.message??e),reservation.id);this.#db.prepare("UPDATE slots SET status='FAILED_OR_AMBIGUOUS' WHERE id=?").run(slotId);this.#halt('DISPATCH_FAILED_OR_AMBIGUOUS');});
   }catch(writeError){
    if(!cancellation)throw writeError;
    // Never retry a send or invent a settled attempt when the transaction
    // rolled back. Poison this instance and attempt a separate durable halt.
    this.#persistenceFailed=true;
    const failures=[e,writeError];
    try{this.#tx(()=>this.#halt('GUARD_FAILURE_PERSISTENCE_FAILED'));}catch(haltError){failures.push(haltError);}
    throw new AggregateError(failures,'GUARD_FAILURE_PERSISTENCE_FAILED');
   }
   throw e;
  }finally{
   clearTimeout(timer);
   // Unconditional drain, including exceptions thrown by the failure-write
   // transaction or the fallback halt. Keep the guard active until it ends.
   try{if(cancellation){cancellation.abort();if(transportTask)await transportTask.catch(()=>{});}}
   finally{this.#active=false;}
  }
 }
}
