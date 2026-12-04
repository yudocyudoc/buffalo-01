import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {marked} from 'marked';
import {completion} from '../../../infra/full-runtime/gateway.mjs';
import {engineCompletion} from '../../../infra/full-runtime/engine-gateway.mjs';
import {ENGINE_ALIAS,ENGINE_ENDPOINT,ENGINE_MAX_TOKENS} from '../../../infra/full-runtime/engine-protocol.mjs';
import {ENDPOINT} from '../../../infra/private-merlin/protocol.mjs';
import {makeUnsignedProposal,publicFingerprint,signApprovedProposal,verifySignedHandoff,fullPilotQuote} from './pilot-permit-handoff.mjs';
import {verifyNativeFullAdmission} from './native-binding-relay.mjs';
import {claimIdentity,openLivePilot,verifyLivePermit} from './quote-rehearsal-broker.mjs';
import {FULL_PHASE,FULL_ALIAS_PHASE,FULL_RECOVERY_PHASE,fullPilotLedger,fullAliasPilotLedger,fullRecoveryPilotLedger,verifyFullPilotLedger,assertAliasLivePayload} from './full-pilot-plan.mjs';
import {savedRunClient,validateFullPlanner,verifyFullPlannerHistory} from './full-saved-runs.mjs';
import {POLICY} from './semantic-live-plan.mjs';
import {ARCHIVED_INVALID_BASELINE_ID,exerciseFullPilotFixture} from './full-pilot-fixture.mjs';
import {runFullPilot,summarizeFullExecution} from './full-pilot-runner.mjs';
import {FULL_ALIAS_ERROR,FULL_RUN_ALIASES,FULL_SAVED_RUN_ALIASES,validateAnalysisRunAliases,invokeFullAnalysisTool} from '../../../agent/tools/builtin/fullSavedRunAliases.js';
import {createDiscussModelAcrossRunsTool} from '../../../agent/tools/builtin/discussModelAcrossRuns.js';
import {createDiscussModelWithSeldonTool} from '../../../agent/tools/builtin/discussModelWithSeldon.js';

const model=POLICY.model;
const feedbackCall={id:'feedback',type:'function',function:{name:'get_feedback_information',arguments:'{"runIds":["A"]}'}};
const tool=name=>({type:'function',function:{name,parameters:{type:'object'}}});
const usage={prompt_tokens:100,completion_tokens:7,total_tokens:107};
const reply=tool_calls=>({model,usage,choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls}}]});

test('Full offers native feedback, reading and analysis alongside run data without introducing a tool order',async()=>{
 const tools=['get_feedback_information','read_file','get_variable_data','get_run_info','discuss_model_across_runs','run_model','update_model'].map(tool);
 const messages=[{role:'user',content:fullPilotLedger().question}];
 const binding={run(m,wire){
  assert.equal(m,model);assert.deepEqual(wire.tools,tools.slice(0,-2));
  validateFullPlanner(reply([feedbackCall]),wire,[]);
  return reply([feedbackCall]);
 }};
 let receipt;
 const result=await completion(new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model,messages,tools})}),binding,()=>1,(_,r)=>{receipt=r;},{fullSavedRuns:true,engineEnabled:true});
 assert.equal(result.status,200);
 assert.deepEqual((await result.json()).choices[0].message.tool_calls,[feedbackCall]);
 assert.equal(receipt.channel,'original-planner');assert.match(receipt.request_sha256,/^[a-f0-9]{64}$/);
 assert.throws(()=>validateFullPlanner(reply([{...feedbackCall,function:{...feedbackCall.function,name:'run_model'}}]),{tools:tools.slice(0,-2)},[]),/tools_offered/);
});

test('Full checks the model-selected tool history against completed events without comparing it to a template',()=>{
 const question=fullPilotLedger().question,second={id:'data',type:'function',function:{name:'get_variable_data',arguments:'{}'}};
 const choice=reply([feedbackCall,second]),prior=[{kind:'planner',response:JSON.stringify(choice)}];
 const sessionId='sess_'+'a'.repeat(32);
 const events=[feedbackCall,second].map(call=>({
  type:'tool_call_completed',sessionId,callId:call.id,toolName:call.function.name,result:[{type:'text',text:call.id}]
 }));
 const wire={messages:[{role:'user',content:question},choice.choices[0].message,
  ...events.map(event=>({role:'tool',tool_call_id:event.callId,content:event.callId}))]};
 assert.equal(verifyFullPlannerHistory(wire,prior,{sessionId,events,requests:[]},question).tool_event_sha256.length,2);
 assert.throws(()=>verifyFullPlannerHistory(wire,prior,{sessionId,events:events.toReversed(),requests:[]},question),/FULL_WS_TOOL_IDENTITY/);
 assert.throws(()=>validateFullPlanner(reply([feedbackCall]),{tools:[tool('get_feedback_information')]},prior),/FULL_TOOL_ID_REPLAY/);
});

test('Full saved-run client answers requests in either order and rejects unknown runs and simulation',()=>{
 const rows=['A','B'].map((id,i)=>({id,model:{variables:[{name:'My stock'}]},run:{series:{time:[0,1],my_stock:[i,i+1]}},feedback:{content:{feedbackLoops:[id]}}}));
 const client=savedRunClient(rows);
 assert.deepEqual(client({type:'feedback_request',runIds:[]}),{runIds:['A','B'],feedbackContent:rows.map(r=>r.feedback.content)});
 assert.deepEqual(client({type:'get_variable_data',runIds:['B'],variableNames:['My stock']}),{B:{time:[0,1],'My stock':[1,2]}});
 assert.deepEqual(client({type:'get_run_info'}).runs.map(r=>r.name),['Baseline','Intervention']);
 assert.throws(()=>client({type:'feedback_request',runIds:['unknown']}),/FULL_UNKNOWN_SAVED_RUN/);
 assert.throws(()=>client({type:'run_model'}),/FULL_SAVED_RUNS_READ_ONLY/);
});

test('Full aliases are session-local, exact and preserve native evidence identity',()=>{
 const rows=['original-A','original-B'].map((id,i)=>({id,model:{variables:[{name:'x'}]},
  run:{series:{time:[0,1],x:[i,i+1]}},feedback:{content:{feedbackLoops:[id],provenance:{run_id:id}}}}));
 const client=savedRunClient(rows,FULL_SAVED_RUN_ALIASES);
 const bindings=[];
 assert.deepEqual(client({type:'get_run_info'}).runs.map(r=>r.id),FULL_RUN_ALIASES);
 assert.throws(()=>client({type:'feedback_request',runIds:[ARCHIVED_INVALID_BASELINE_ID,'intervention']},bindings),/FULL_UNKNOWN_SAVED_RUN: use baseline or intervention/);
 assert.deepEqual(bindings,[{requested_id:ARCHIVED_INVALID_BASELINE_ID,native_run_id:null},{requested_id:'intervention',native_run_id:'original-B'}]);
 assert.throws(()=>client({type:'feedback_request',runIds:['Baseline']}),/FULL_UNKNOWN_SAVED_RUN/);
 assert.throws(()=>client({type:'feedback_request',runIds:['baseline','baseline']}),/FULL_UNKNOWN_SAVED_RUN/);
 const feedback=client({type:'feedback_request',runIds:['intervention','baseline']});
 assert.deepEqual(feedback.feedbackContent.map(x=>[x.run_alias,x.provenance.run_id]),[['intervention','original-B'],['baseline','original-A']]);
 assert.equal(rows[0].feedback.content.run_alias,undefined);
 assert.deepEqual(client({type:'get_variable_data',runIds:['baseline'],variableNames:['x']}),{baseline:{time:[0,1],x:[0,1]}});
 const other=savedRunClient(rows.toReversed(),FULL_SAVED_RUN_ALIASES);
 assert.deepEqual(other({type:'get_variable_data',runIds:['baseline'],variableNames:['x']}),{baseline:{time:[0,1],x:[1,2]}});
 const session={context:{savedRunIdentity:FULL_SAVED_RUN_ALIASES}};
 assert.throws(()=>validateAnalysisRunAliases(session,[ARCHIVED_INVALID_BASELINE_ID]),/FULL_UNKNOWN_SAVED_RUN/);
 assert.throws(()=>validateAnalysisRunAliases(session,['baseline'],ARCHIVED_INVALID_BASELINE_ID),/FULL_UNKNOWN_SAVED_RUN/);
 assert.doesNotThrow(()=>validateAnalysisRunAliases(session,[...FULL_RUN_ALIASES],'intervention'));
 assert.doesNotThrow(()=>validateAnalysisRunAliases({},[ARCHIVED_INVALID_BASELINE_ID]));
});

test('The Full protocol binds a distinct claim, plan and permit while live launch is disabled',()=>{
 const ledger=fullPilotLedger(),key=generateKeyPairSync('ed25519');
 const publicPem=key.publicKey.export({type:'spki',format:'pem'}),privatePem=key.privateKey.export({type:'pkcs8',format:'pem'});
 const signerSha256=publicFingerprint(publicPem);
 const now=Date.now(),expectedHead='a'.repeat(40),accountId='b'.repeat(32),runId='c'.repeat(32);
 const proposal=makeUnsignedProposal({templates:ledger,expectedHead,accountId,runId,signerSha256,budgetNano:450000000,
  maxCalls:16,notBeforeMs:now-1000,expiresMs:now+1000,phase:FULL_PHASE});
 const envelope=signApprovedProposal(proposal,privatePem,signerSha256,proposal.canonical_sha256);
 const trust={templates:ledger,expectedHead,expectedRunId:runId,accountId,trustedPublicKey:publicPem};
 assert.equal(verifySignedHandoff(proposal,envelope,trust,now).payload.plan_sha256,ledger.plan_sha256);
 assert.throws(()=>verifySignedHandoff(proposal,envelope,{...trust,templates:{}},now),/FULL_PERMIT_PROTOCOL/);
 assert.throws(()=>verifyFullPilotLedger({...ledger,rows:[ledger.rows[0]]}),/FULL_PILOT_PLAN/);
 assert.notEqual(proposal.claim_key,claimIdentity({...proposal.payload,phase:'pilot_retry_2'}));
 assert.throws(()=>openLivePilot(null,ledger,envelope,trust),/LIVE_ACTIVATION_DISABLED/);
 const alias=fullAliasPilotLedger();
 assert.notEqual(alias.plan_sha256,ledger.plan_sha256);
 assert.throws(()=>assertAliasLivePayload(envelope.payload),/FULL_ALIAS_LIVE_PERMIT_REQUIRED/);
 const aliasProposal=makeUnsignedProposal({templates:alias,expectedHead,accountId,runId,signerSha256,budgetNano:449152000,
  maxCalls:16,notBeforeMs:now-1000,expiresMs:now+1000,phase:FULL_ALIAS_PHASE});
 const aliasEnvelope=signApprovedProposal(aliasProposal,privatePem,signerSha256,aliasProposal.canonical_sha256);
 const aliasTrust={...trust,templates:alias};
 assert.equal(verifySignedHandoff(aliasProposal,aliasEnvelope,aliasTrust,now).payload.plan_sha256,alias.plan_sha256);
 assert.throws(()=>assertAliasLivePayload(aliasEnvelope.payload),/FULL_ALIAS_LIVE_PERMIT_REQUIRED/);
 const recovery=fullRecoveryPilotLedger();
 const next=makeUnsignedProposal({templates:recovery,expectedHead,accountId,runId,signerSha256,budgetNano:449152000,maxCalls:16,notBeforeMs:now-1000,expiresMs:now+1000,phase:FULL_RECOVERY_PHASE});
 const nextEnvelope=signApprovedProposal(next,privatePem,signerSha256,next.canonical_sha256);
 assert.doesNotThrow(()=>assertAliasLivePayload(nextEnvelope.payload));
 assert.equal(verifySignedHandoff(next,nextEnvelope,{...trust,templates:recovery},now).payload.plan_sha256,recovery.plan_sha256);
 assert.equal(new Set([proposal.claim_key,aliasProposal.claim_key,next.claim_key]).size,3);
 assert.equal(claimIdentity({...next.payload,run_id:'d'.repeat(32),implementation_head:'e'.repeat(40)}),next.claim_key,'RECOVERY_ONE_SHOT_INVARIANT');
 assert.deepEqual(recovery.rows,alias.rows);assert.equal(recovery.question,alias.question);assert.deepEqual(recovery.source,alias.source);assert.equal(recovery.model,alias.model);assert.equal(recovery.provider_calls_max,alias.provider_calls_max);
 assert.throws(()=>verifyLivePermit(nextEnvelope,aliasTrust,now),/FULL_PERMIT_PROTOCOL/);
 assert.notEqual(aliasProposal.claim_key,proposal.claim_key);
 assert.throws(()=>openLivePilot(null,alias,aliasEnvelope,aliasTrust),/LIVE_ACTIVATION_DISABLED/);
 assert.throws(()=>verifyLivePermit(aliasEnvelope,trust,now),/FULL_PERMIT_PROTOCOL/);
 assert.throws(()=>verifyLivePermit({payload:aliasEnvelope.payload,signature:envelope.signature},aliasTrust,now),/SIGNATURE_INVALID/);
 assert.throws(()=>makeUnsignedProposal({templates:ledger,expectedHead,accountId,runId,signerSha256,budgetNano:449152000,
  maxCalls:16,notBeforeMs:now-1000,expiresMs:now+1000,phase:FULL_ALIAS_PHASE}),/FULL_HANDOFF_PHASE_MISMATCH/);
});

test('The Full host rejects mismatched and historical live plans before binding',async()=>{
 const ledger=fullAliasPilotLedger();
 const withPermit=(plan_sha256,live_transport)=>({
  snapshot:()=>({attempts:[],quote_broker:{permit:{payload:{plan_sha256,phase:plan_sha256===ledger.plan_sha256?FULL_ALIAS_PHASE:FULL_PHASE}},live_transport}})
 });
 const bindProvider=()=>assert.fail('binding must not be opened');
 await assert.rejects(runFullPilot({ledger,broker:withPermit(fullPilotLedger().plan_sha256,'DISABLED'),bindProvider}),/HOST_PERMIT_PLAN/);
 const old=fullPilotLedger();
 await assert.rejects(runFullPilot({ledger:old,broker:withPermit(old.plan_sha256,'LIVE'),bindProvider}),/FULL_ALIAS_LIVE_PERMIT_REQUIRED/);
});

test('Full accounting distinguishes returned planner, ambiguous engine, tool outcomes and untouched E',()=>{
 const ledger=fullPilotLedger(),[a,e]=ledger.rows;
 const attempts=[
  {id:a.id+':1',slot:a.id,kind:'planner',status:'RETURNED',response:JSON.stringify(reply([feedbackCall])),reserved:100,charged:20},
  {id:a.id+':2',slot:a.id,kind:'engine',status:'FAILED_OR_AMBIGUOUS',reserved:200,charged:null}
 ];
 const snapshot={attempts,slots:[{id:a.id,status:'FAILED_OR_AMBIGUOUS'},{id:e.id,status:'PENDING'}],
  transport_receipts:[{attempt_id:attempts[0].id,status:'OBSERVED'},{attempt_id:attempts[1].id,status:'AMBIGUOUS'}],
  session_seals:[{slot:a.id,status:'FAILED',reason:'SESSION_VERIFICATION_FAILED'}],
  reconciled_attempts:[],preflight_rejections:[{slot:a.id}],quote_broker:{live_transport:'LIVE'}};
 const sessions=[{slot:a.id,status:'FAILED',error:'engine failed',events:[{isError:true}],requests:[{is_error:true}],gateway_receipts:[]}];
 const report=summarizeFullExecution(ledger,sessions,snapshot);
 assert.equal(report.live_provider_calls,null);
 assert.equal(report.totals.planner_reservations,1);
 assert.equal(report.totals.engine_reservations,1);
 assert.equal(report.totals.tools_requested_in_accepted_turns,1);
 assert.equal(report.totals.tools_completed,1);
 assert.equal(report.totals.tool_errors,1);
 assert.equal(report.totals.client_errors,1);
 assert.equal(report.totals.charged_or_held_nano_usd,220);
 assert.equal(report.totals.reconciled_attempts,0);
 assert.deepEqual(report.cases[0].transport_statuses,{AMBIGUOUS:1,OBSERVED:1});
 assert.equal(report.cases[0].terminal_reason,'engine failed');
 assert.equal(report.cases[1].status,'NOT_EXECUTED');
 assert.equal(report.cases[1].reservations,0);
 assert.equal(summarizeFullExecution(ledger,sessions,{...snapshot,quote_broker:{live_transport:'DISABLED'}}).live_provider_calls,0);
});

// Runs with the pinned archive when supplied. The original app/WS is exercised
// separately by offline.mjs. This rehearsal tests the actual gateway and broker
// with an in-process session driver and no sockets or model provider.
const archive=process.env.BUFFALO_FULL_TEST_ARCHIVE_DIR;
test('Native relay verifies the same Full signed permit on the pinned archive before any binding or claim', {skip:!archive},async()=>{
 const key=generateKeyPairSync('ed25519'),pub=key.publicKey.export({type:'spki',format:'pem'}),priv=key.privateKey.export({type:'pkcs8',format:'pem'});
 const now=Date.now(),accountId='e0cb52526a69c0f48f001901a5b9a640',expectedHead='a'.repeat(40),runId='b'.repeat(32);
 const signerSha256=publicFingerprint(pub),ledger=fullRecoveryPilotLedger(),quote=fullPilotQuote();
 assert.equal(quote.upper_bound_nano_usd,449152000);
 const proposal=makeUnsignedProposal({templates:ledger,expectedHead,accountId,runId,signerSha256,budgetNano:quote.upper_bound_nano_usd,maxCalls:16,notBeforeMs:now-1000,expiresMs:now+60000,phase:FULL_RECOVERY_PHASE});
 const envelope=signApprovedProposal(proposal,priv,signerSha256,proposal.canonical_sha256);
 const c={accountId,input:archive,expectedHead,expectedRunId:runId,signerSha256,expectedCanonicalSha256:proposal.canonical_sha256};
 assert.equal((await verifyNativeFullAdmission(c,proposal,envelope,pub,now)).payload.plan_sha256,ledger.plan_sha256);
 await assert.rejects(verifyNativeFullAdmission(c,{...proposal,payload:{...proposal.payload,phase:'pilot_retry_2'}},envelope,pub,now),/FULL_ALIAS_LIVE_PERMIT_REQUIRED/);
 await assert.rejects(verifyNativeFullAdmission({...c,expectedHead:'c'.repeat(40)},proposal,envelope,pub,now),/HEAD_MISMATCH/);
 await assert.rejects(verifyNativeFullAdmission(c,proposal,envelope,pub,now+60001),/PERMIT_WINDOW/);
});
test('Archived A/E through Full host, controlled original gateways and durable broker', {skip:!archive},async()=>{
 const out=mkdtempSync(join(tmpdir(),'buffalo-full-rehearsal-'));
 const receipts=new Map();let provider,sequence=0,sessionCount=0;
 const reserve=()=>++sequence,record=(id,value)=>receipts.set(id,value);
 const ai={run:(m,w)=>provider(m,w)},post=(url,body)=>new Request(url,{method:'POST',body:JSON.stringify(body)});
 const runEngine=async question=>{
  const response=await engineCompletion(post(ENGINE_ENDPOINT,{model:ENGINE_ALIAS,invocation_id:crypto.randomUUID(),stream:false,
   messages:[{role:'user',content:question}],max_completion_tokens:ENGINE_MAX_TOKENS,response_format:{
    type:'json_schema',json_schema:{type:'object',properties:{response:{type:'string'},feedbackInformationRequired:{type:'boolean'}}}
   }}),ai,reserve,record);
  assert.equal(response.status,200);return (await response.json()).choices[0].message.content;
 };
 try{
  const report=await exerciseFullPilotFixture(archive,out,{
   key:'fixture',bindProvider:callback=>{provider=callback;},
   request:path=>receipts.has(Number(path.split('/').at(-1)))?Response.json(receipts.get(Number(path.split('/').at(-1)))):new Response(null,{status:404}),
   session:async({model:current,scenario})=>{
    const sessionId='sess_'+String(++sessionCount).padStart(32,'0'),trace=[];
    const messages=[{role:'user',content:scenario.message}];
    const tools=['get_run_info','get_variable_data','get_feedback_information','read_file','discuss_model_across_runs','discuss_model_with_seldon','run_model'].map(tool);
    let feedback,behavior;
    scenario.onSessionCreated(sessionId);
    for(;;){
     const http=await completion(post(ENDPOINT,{model,messages,tools}),ai,reserve,record,{fullSavedRuns:true,engineEnabled:true});
     assert.equal(http.status,200);
     const choice=(await http.json()).choices[0];
     if(choice.finish_reason==='stop'){
      scenario.verify(current,trace);
      return {session_id:sessionId,updated:0,terminal_verified:true,output:marked.parse(choice.message.content),tools:trace};
     }
     messages.push({...choice.message,content:choice.message.content??''});
     for(const call of choice.message.tool_calls){
      const name=call.function.name,args=JSON.parse(call.function.arguments),frame={sessionId,requestId:call.id,...args};
      const read=(type,accept=value=>value)=>{
       const reply=scenario.clientReply({...frame,type},current);
       if(reply.isError){isError=true;return reply.result;}
       return accept(reply.result);
      };
      let data,isError=false;
      if(name==='get_run_info')data=read(name);
      if(name==='get_feedback_information')data=read('feedback_request',value=>{
       feedback=value;return {runIds:value.runIds,filePath:'/session/feedback.json'};
      });
      if(name==='get_variable_data')data=read(name,value=>{
       behavior=value;return {filePath:'/session/variable_data_1.json'};
      });
      if(name==='read_file')data={content:JSON.stringify(behavior)};
      if(name.startsWith('discuss_model_')){
       const declaration=(name==='discuss_model_across_runs'?createDiscussModelAcrossRunsTool:createDiscussModelWithSeldonTool)(null,null,null,null);
       const result=await invokeFullAnalysisTool({context:scenario.capabilities.context},name,{
        ...declaration,handler:async input=>({isError:false,content:[{type:'text',text:await runEngine(JSON.stringify({prompt:input.prompt,feedback,behavior}))}]})
       },args);
       isError=result.isError;data=result.content[0].text;
      }
      const content=typeof data==='string'?data:JSON.stringify(data);
      trace.push({event:'tool_call_notification',callId:call.id,name},{event:'tool_call_completed',callId:call.id,name,isError});
      scenario.onToolCompleted({type:'tool_call_completed',sessionId,callId:call.id,toolName:name,result:[{type:'text',text:content}],isError});
      messages.push({role:'tool',tool_call_id:call.id,content});
     }
    }
   }
  });
  assert.equal(report.live_provider_calls,0);
  assert.deepEqual(report.ledger.session_seals.map(s=>s.status),['VERIFIED','VERIFIED']);
  assert.equal(report.ledger.reconciled_attempts.length,15);
  assert.equal(report.accounting.totals.planner_reservations,13);
  assert.equal(report.accounting.totals.engine_reservations,2);
  assert.equal(report.accounting.totals.tools_requested_in_accepted_turns,13);
  assert.equal(report.accounting.totals.tools_completed,13);
  assert.equal(report.accounting.totals.tool_errors,3);
  assert.equal(report.accounting.totals.client_requests,7);
  assert.equal(report.accounting.totals.reconciled_attempts,15);
  assert.deepEqual(report.accounting.cases.map(c=>c.status),['VERIFIED','VERIFIED']);
  assert.deepEqual(report.sessions.map(s=>s.output_text),['Controlled terminal output A.','Controlled terminal output E.']);
 }finally{rmSync(out,{recursive:true,force:true});}
});

import {createStructuredReview,calculatedFacts} from './full-calculated-facts.mjs';
import {fullOfferedTools} from './full-saved-runs.mjs';
test('Structured facts are not available to the historical live tool ceiling',()=>{
 const wire={tools:[tool('client_get_saved_comparison_facts')]};
 assert.throws(()=>fullOfferedTools(wire),/FULL_TOOL_SCOPE/);
 assert.doesNotThrow(()=>fullOfferedTools(wire,{facts:true}));
});
test('Structured review refuses premature close and a fabricated fact reference',()=>{
 const prepared={caseId:'X',evidence_sha256:'a'.repeat(64),selected:[{run:{series:{time:[0,1,2]}}}],feedbacks:[{normalization:'n'},{normalization:'n'}],
 reference:{samples:3,time_units:'day',identities:[{run_id:'a'},{run_id:'b'}],trajectories:[{variable:'x',delta:{min:{value:10},max:{value:10}}}]}};
 const r=createStructuredReview(prepared);
 assert.throws(()=>r.assertTerminal('invented prose'),/FULL_STRUCTURED_TERMINAL_NOT_APPROVED/);
 const p=calculatedFacts(prepared,{sections:['trajectories'],variables:['x']});
 assert.equal(p.grid.samples,3);
 const f=r.handle({toolName:'get_saved_comparison_facts',arguments:{sections:['trajectories'],variables:['x']}},[],[]);
 const claim={kind:'constant_offset',variable:'x',value:10,fact_id:f.fact_id};
 const review={toolName:'review_saved_comparison_claims',arguments:{claims:[claim],limits:['structure','activity','relative_scores','dominance','limits']}};
 const missing=r.handle(review,[],[]);
 assert.equal(missing.status,'REVIEW_REQUIRED');assert.equal(missing.claims[0].reference_verdict.status,'supported');
 const event={toolName:'client_get_saved_comparison_facts',callId:'f',isError:false,result:[{type:'text',text:JSON.stringify(f,null,2)}]};
 const attempt={kind:'planner',request:JSON.stringify({messages:[{role:'tool',tool_call_id:'f',content:JSON.stringify(f,null,2)}]})};
 const good=r.handle(review,[attempt],[event]);assert.equal(good.status,'ANNOTATED_CLAIMS_ACCEPTED');
 assert.doesNotThrow(()=>r.assertTerminal(good.approved_terminal));
 assert.throws(()=>r.assertTerminal(good.approved_terminal+' extra unverified prose'),/FULL_STRUCTURED_TERMINAL_NOT_APPROVED/);
 r.handle(review,[],[]);assert.throws(()=>r.assertTerminal(good.approved_terminal),/FULL_STRUCTURED_TERMINAL_NOT_APPROVED/);
});

import {fullComparisonPilotLedger} from './full-pilot-plan.mjs';
test('Signed comparison arms have distinct one-shot identities and exact equal ceilings', {skip:!archive},async()=>{
 const key=generateKeyPairSync('ed25519'),pub=key.publicKey.export({type:'spki',format:'pem'}),priv=key.privateKey.export({type:'pkcs8',format:'pem'});
 const now=Date.now(),accountId='e0cb52526a69c0f48f001901a5b9a640',expectedHead='a'.repeat(40),runId='b'.repeat(32),signerSha256=publicFingerprint(pub);
 const plans=['full','direct'].map(fullComparisonPilotLedger);
 assert.deepEqual(plans[0].rows,plans[1].rows);assert.equal(plans[0].question,plans[1].question);assert.equal(plans[0].model,plans[1].model);
 const proposals=plans.map(templates=>makeUnsignedProposal({templates,expectedHead,accountId,runId,signerSha256,budgetNano:449152000,maxCalls:16,notBeforeMs:now-1000,expiresMs:now+60000,phase:templates.phase}));
 assert.equal(new Set([...proposals.map(p=>p.claim_key),claimIdentity({...proposals[0].payload,plan_sha256:fullRecoveryPilotLedger().plan_sha256,phase:FULL_RECOVERY_PHASE})]).size,3);
 for(const [i,p] of proposals.entries()){
  const envelope=signApprovedProposal(p,priv,signerSha256,p.canonical_sha256);
  const c={accountId,input:archive,expectedHead,expectedRunId:runId,signerSha256,expectedCanonicalSha256:p.canonical_sha256};
  assert.equal((await verifyNativeFullAdmission(c,p,envelope,pub,now)).payload.plan_sha256,plans[i].plan_sha256);
  assert.throws(()=>verifyLivePermit(envelope,{expectedHead,expectedRunId:runId,accountId,templates:plans[1-i],trustedPublicKey:pub},now),/FULL_PERMIT_PROTOCOL/);
  assert.throws(()=>assertAliasLivePayload({...p.payload,max_calls:17}),/FULL_COMPARISON_EXACT_CEILING/);
  assert.throws(()=>assertAliasLivePayload({...p.payload,budget_nano_usd:449152001}),/FULL_COMPARISON_EXACT_CEILING/);
  assert.equal(claimIdentity({...p.payload,run_id:'d'.repeat(32)}),p.claim_key);
 }
});

import {FACT_CLIENT_TOOLS_V2} from './full-calculated-facts.mjs';
import {loadFullPilotInputs as loadFactInputs} from './pilot-permit-handoff.mjs';
test('All seven archived fact requests return exact scoped facts or explicit diagnostics', {skip:!archive},async()=>{
 const {cases}=await loadFactInputs(archive,{comparisonArm:'full'});
 const archivedZip=process.env.BUFFALO_FACT_FAILURE_ZIP;
 assert(archivedZip,'FACT_FAILURE_ARCHIVE_REQUIRED');
 const archiveBytes=readFactArchive(archivedZip);
 assert.equal(hashFactArchive('sha256').update(archiveBytes).digest('hex'),'c2dde76edd313a920baaab94568d114613cf9cc1c23e460550f461fa7fe415b0');
 const failed=JSON.parse(unzipFactArchive('unzip',['-p',archivedZip,'bound-pilot-report.json'],{maxBuffer:32*1024*1024}));
 const sections=['trajectories','structure','activity','relative_scores','dominance','normalization'];
 const requests=[
 ['A',undefined,'COMPLETE_REQUESTED_SCOPE',3],['A',['*'],'COMPLETE_REQUESTED_SCOPE',3],
 ['A',['Population','Resources','Consumption'],'PARTIAL',0],['A',['Inventory','Workers','demand'],'PARTIAL',2],
 ['E',[],'COMPLETE_REQUESTED_SCOPE',3],['E',['*'],'COMPLETE_REQUESTED_SCOPE',3],['E',['Deer Population','Predator Population','Food'],'PARTIAL',2]];
 const archivedRequests=failed.sessions.flatMap(s=>s.requests.filter(r=>r.request.toolName==='get_saved_comparison_facts').map(r=>[s.caseId,r.request.arguments]));
 assert.deepEqual(archivedRequests,requests.map(([caseId,variables])=>[caseId,{sections,...(variables===undefined?{}:{variables})}]));
 for(const [caseId,variables,status,n] of requests){
  const args={sections,...(variables===undefined?{}:{variables})};
  assert.throws(()=>calculatedFacts(cases[caseId],args));
  const p=calculatedFacts(cases[caseId],args,{version:2});
  assert.equal(p.coverage.status,status);assert.equal(p.scope.variables.length,n);assert(p.fact_id);
  assert(Buffer.byteLength(JSON.stringify(p))<40000);
  assert.deepEqual(p.facts.trajectories?.map(t=>t.variable)??[],cases[caseId].reference.trajectories.filter(t=>p.scope.variables.includes(t.variable)).map(t=>t.variable));
  if(variables?.includes('demand'))assert.deepEqual(p.coverage.unreturned_variables,[{requested:'demand',reason:'NOT_IN_SELECTED_REFERENCE'}]);
  if(variables?.includes('Food'))assert.deepEqual(p.coverage.unreturned_variables,[{requested:'Food',reason:'NOT_IN_SELECTED_REFERENCE'}]);
  if(caseId==='A'&&n===3){
   const t=p.facts.trajectories.find(t=>t.variable==='inventory');
   assert.equal(t.delta.min.value,10);assert.equal(t.delta.max.value,10);
   assert.deepEqual(t.delta.min.times,{kind:'ALL_SAVED_GRID_TIMES',count:961,time_sha256:p.grid.time_sha256});
  }
 }
 const rejected=calculatedFacts(cases.A,{sections:['trajectories'],variables:['Population']},{version:2});
 assert.equal(rejected.error,'NO_REQUESTED_TRAJECTORIES_AVAILABLE');assert.equal(rejected.fact_id,undefined);
 assert.equal(FACT_CLIENT_TOOLS_V2.length,2);
 const prior=fullComparisonPilotLedger('full',{version:1}),next=fullComparisonPilotLedger('full');
 assert.notEqual(prior.plan_sha256,next.plan_sha256);
 assert.throws(()=>assertAliasLivePayload({phase:prior.phase,plan_sha256:prior.plan_sha256,max_calls:16,budget_nano_usd:449152000}),/HISTORICAL_COMPARISON_ADMISSION/);
});

import {readFileSync as readFactArchive} from 'node:fs';
import {createHash as hashFactArchive} from 'node:crypto';
import {execFileSync as unzipFactArchive} from 'node:child_process';

import {checkPairedComparisonClaim as checkLabClaim} from '../../../infra/full-runtime/ltm-fidelity.mjs';
test('Analytic lab distinguishes loop activity from dominance and endpoint from between-run delta',()=>{
 const grid=[0,1,2],reference={samples:3,activity:[{baseline:{id:'P0/B1',active_samples:2},comparison:{id:'P0/B1',active_samples:2}}],trajectories:[{variable:'predator',baseline:{initial:8000,final:8013.14},comparison:{initial:8000,final:7884.10}}]};
 const activity={kind:'cycle_active_samples',side:'comparison',loop:'P0/B1',start:0,end:2,value:0};
 assert.equal(checkLabClaim(reference,activity,grid).status,'contradicted');
 assert.equal(checkLabClaim(reference,{...activity,value:2},grid).status,'supported');
 assert.equal(checkLabClaim(reference,{...activity,loop:'P0/B9'},grid).status,'unverified');
 assert.equal(checkLabClaim(reference,{...activity,start:1},grid).status,'unverified');
 const endpoint={kind:'trajectory_endpoint',side:'baseline',variable:'predator',endpoint:'final',start:0,end:2,decimals:2,value:8013.14};
 assert.equal(checkLabClaim(reference,endpoint,grid).status,'supported');
 assert.equal(checkLabClaim(reference,{...endpoint,side:'comparison'},grid).status,'contradicted');
 assert.equal(checkLabClaim(reference,{...endpoint,decimals:16},grid).status,'unverified');
});
test('Mentor is limited to the new analysis lab ceiling',()=>{
 const wire={tools:[tool('discuss_with_mentor')]};
 assert.throws(()=>fullOfferedTools(wire,{facts:true}),/FULL_TOOL_SCOPE/);
 assert.doesNotThrow(()=>fullOfferedTools(wire,{facts:true,analysisLab:true}));
});
