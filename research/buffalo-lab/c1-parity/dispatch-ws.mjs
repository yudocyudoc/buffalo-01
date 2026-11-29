// Actual isolated WS and original gateways; all AI binding calls cross the
// host guard. No real provider, no simulation reruns. Direct arms bypass WS
// by design and use the exact frozen candidate requests.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PINS,POLICY} from './semantic-live-plan.mjs';
import {prepareAcceptedCase,SOURCE,verifyCaptureReceipt} from './semantic-packets.mjs';
import {FixtureDispatchGuard,fixtureAuthorization} from './semantic-dispatch-guard.mjs';
import {exerciseSemanticCapture} from './semantic-capture-ws.mjs';
import {verifyThreeWayReceipt} from './dispatch-history.mjs';
import {fixtureBroker} from './controlled-broker-fixture.mjs';
import {quoteWsFixture} from './quote-ws-fixture.mjs';
import {quotedReserve,quotedUsage} from './commercial-contract.mjs';
export async function exerciseGuardedWs(request,key,useProvider,input,out,{feedbackVariant='resolved',variantExperiment=false,dynamicPlannerIds=false,fault=null,transportExperiment=false,brokerHead=null,quoteBroker=false}={}){
 assert(!quoteBroker||brokerHead,'QUOTE_REQUIRES_BROKER');
 assert(!brokerHead||(transportExperiment&&dynamicPlannerIds&&variantExperiment&&!fault),'BROKER_REHEARSAL_POSITIVE_ONLY');
 const transportFault=['disconnect-reserved','disconnect-settled','receipt-unavailable','progress-only','late-tool'].includes(fault);assert(!transportFault||transportExperiment,'TRANSPORT_MODE_REQUIRED');assert(!transportExperiment||dynamicPlannerIds,'TRANSPORT_REQUIRES_DYNAMIC');
 assert([null,'foreign-history','foreign-all','wrong-action','binding-exception','disconnect-reserved','disconnect-settled','receipt-unavailable','progress-only','late-tool'].includes(fault),'FAULT_MODE');assert(!fault||dynamicPlannerIds,'FAULT_REQUIRES_DYNAMIC');
 assert(['no-demand','resolved','unresolved'].includes(feedbackVariant),'FEEDBACK_VARIANT');
 const demands=feedbackVariant!=='no-demand',nestedCount=demands?2:1,guidedCount=4+nestedCount,expectedFlag=feedbackVariant==='unresolved';
 mkdirSync(out,{recursive:true});
 const read=(file,hash,name)=>{const path=join(input,file);assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),hash);return JSON.parse(execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024}));};
 const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
 const families=read('families.zip',SOURCE.archive_sha256,'c1-parity-families-false-false-false-false-false-false-false-true.json');
 const familiesFile=join(out,'families.json');writeFileSync(familiesFile,JSON.stringify(families));
 const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
 // Derive the five-call variant only by removing the retry engine template.
 // The final planner template stays pinned except actual observed tool texts.
 const templates=Object.fromEntries(Object.entries(cases).map(([id,c])=>[id,brokerHead||demands?c.calls:[...c.calls.slice(0,4),c.calls[5]]]));
 const db=join(out,'pilot.sqlite'),guard=quoteBroker?quoteWsFixture(out,ledger,templates,brokerHead):brokerHead?fixtureBroker(out,ledger,templates,brokerHead):new FixtureDispatchGuard(db,ledger,fixtureAuthorization(),{templates,dynamicPlannerIds,requireSessionSeal:transportExperiment});
 const report={contract:variantExperiment?'BUFFALO_G1_GUARDED_WS_VARIANTS_V1':'BUFFALO_GUARDED_WS_FIXTURE_V1',...(variantExperiment?{feedback_variant:feedbackVariant,template_indices:demands?[0,1,2,3,4,5]:[0,1,2,3,5],template_sha256:createHash('sha256').update(JSON.stringify(templates)).digest('hex'),semantic_accuracy:'not_measured'}:{}),dynamic_planner_ids:dynamicPlannerIds,transport_experiment:transportExperiment,broker_rehearsal:brokerHead!==null,quote_rehearsal:quoteBroker,fault,status:'PENDING',origin:'controlled_fixture',live_provider_calls:0,live_provider_calls_basis:'loopback-only namespace; controlled fixture; no commercial transport',ws:[],direct:[],history:[]};
 const save=()=>{report.ledger=guard.snapshot();writeFileSync(join(out,'guarded-ws-report.json'),JSON.stringify(report,null,2)+'\n');};save();
 let offset=0,bindingCalls=0,fixtureCalls=0,faultInjected=false;const boundary=[];
 // No implicit fallback at the binding boundary, including between sessions.
 const deny=()=>{throw Error('UNBOUND_FIXTURE_DISPATCH')};useProvider(deny);
 try{
  for(const row of ledger.rows.filter(r=>r.phase==='pilot')){
   const c=cases[row.caseId],p=await prepareAcceptedCase(families,row.caseId);
   assert.equal(p.evidence_sha256,row.evidence_sha256);
   const context={caseId:p.caseId,evidence_sha256:p.evidence_sha256,question:p.question,ids:p.ids,names:p.names,manifest:p.manifest,behavior:p.behavior,feedbacks:p.feedbacks};
   if(row.arm==='merlin_guided'){
    const marker='GUARDED_ILE_'+randomUUID(),final='GUARDED_FINAL_'+randomUUID();
    let observedSessionId=null,socket=null,sessionCompleted=false,closedCode=null,receiptLoss=null,inFlight=null;const toolEvents=[],actionIds=dynamicPlannerIds?Array.from({length:3},()=> 'g1-'+randomUUID()):['capture-1','capture-2','capture-3'];
    const runInfo={runs:p.selected.map(s=>({id:s.id,name:'Simlin revision '+s.run.revision,variables:Object.keys(s.run.series).filter(k=>k!=='time')}))};
    let result,lastTool=null;
    const fixtureFrameTransform=['progress-only','late-tool'].includes(fault)?frame=>{
     if(frame.type==='tool_call_completed')lastTool=structuredClone(frame);
     if(fault==='progress-only'&&frame.type==='agent_text'&&!frame.isThinking&&!frame.isProgress){assert(typeof frame.content==='string');faultInjected=true;return [{...frame,isProgress:true}];}
     if(fault==='late-tool'&&frame.type==='agent_complete'){assert(lastTool);faultInjected=true;return [frame,structuredClone(lastTool)];}
     return [frame];
    }:null;
    const stopSocket=async(reason)=>{
     assert(socket&&socket.readyState===1,'EXPECTED_OPEN_WS');
     const close=new Promise(resolve=>socket.once('close',code=>{closedCode=code;guard.failSession(row.id,observedSessionId,reason);resolve();}));
     socket.terminate();await close;
    };
    const captureRequest=async(path,init)=>{
     const response=await request(path,init);
     if(fault==='receipt-unavailable'&&path==='/project/inference/4'&&!faultInjected){assert(sessionCompleted);assert.equal(response.status,200);const actual=await response.json();assert.equal(actual.status,'OK');receiptLoss={path,actual_gateway_receipt:actual,delivered_status:404,origin:'controlled_read_path_interruption'};faultInjected=true;return new Response(null,{status:404});}
     return response;
    };
    try{result=await exerciseSemanticCapture(captureRequest,key,provider=>{
     useProvider((model,wire)=>{
      const task=(async()=>{
      bindingCalls++;assert.equal(model,POLICY.model);
      const kind=wire.response_format?'engine':'planner';
      const prior=guard.snapshot().attempts.filter(a=>a.slot===row.id);
      if(kind==='planner'){
       const expected=prior.filter(a=>a.kind==='planner').length;
       // WS tool-completion delivery can lag behind the binding request.
       // Wait only for this session's observed events, never replay old results.
       const until=Date.now()+2000;while(toolEvents.length<expected&&Date.now()<until)await new Promise(r=>setTimeout(r,5));
      }
      const entry={binding:bindingCalls,kind,prior:prior.length,callback:false};boundary.push(entry);
      const events=structuredClone(toolEvents);
      if(fault==='foreign-all'&&!faultInjected&&kind==='planner'&&prior.length===2){assert.equal(events.length,2);for(const event of events)event.sessionId='sess_'+'0'.repeat(32);faultInjected=true;entry.injected=fault;}
      if(fault==='foreign-history'&&!faultInjected&&kind==='planner'&&prior.length===2){assert.equal(events.length,2);events[1].sessionId='sess_'+'0'.repeat(32);faultInjected=true;entry.injected=fault;}
      try{const result=await guard.dispatch({slotId:row.id,kind,wire,context},async packet=>{
       fixtureCalls++;entry.callback=true;const stored=guard.snapshot().attempts.find(a=>a.id===packet.attempt_id);assert.equal(stored.status,'RESERVED');assert.equal(stored.request,packet.request);assert.equal(stored.request_sha,packet.request_sha256);
       if(fault==='binding-exception'&&!faultInjected&&kind==='engine'&&prior.length===3){faultInjected=true;entry.injected=fault;throw Error('G1_CONTROLLED_BINDING_EXCEPTION');}
       const response=await provider(model,JSON.parse(packet.request));
       if(fault==='disconnect-reserved'&&!faultInjected&&kind==='engine'&&prior.length===3){faultInjected=true;entry.injected=fault;await stopSocket('WS_DISCONNECTED_RESERVED');}
       if(fault==='wrong-action'&&!faultInjected&&kind==='planner'&&prior.length===1){faultInjected=true;entry.injected=fault;response.choices[0].message.tool_calls[0].function.name='get_run_info';}
       return JSON.stringify(response);
      },{history:{runInfo,events,sessionId:observedSessionId}});
      if(kind==='planner')report.history.push({slot:row.id,seq:prior.length+1,...result.history});entry.status='RETURNED';save();
      if(fault==='disconnect-settled'&&!faultInjected&&kind==='planner'&&prior.length===guidedCount-1){faultInjected=true;entry.injected=fault;await stopSocket('WS_DISCONNECTED_SETTLED');}
      return result.response;}catch(e){entry.status='REJECTED';entry.error=String(e.message??e);save();throw e;}
      })();inFlight=task;return task;
     });
    },join(out,'ws-'+row.caseId+'.json'),familiesFile,row.caseId,{receiptOffset:offset,marker,final,onToolCompleted:event=>toolEvents.push(structuredClone(event)),feedbackVariant,guardedVariant:variantExperiment,actionIds,onSessionCreated:id=>{assert.equal(observedSessionId,null);observedSessionId=id;},onSocket:ws=>{socket=ws;},onSessionCompleted:()=>{sessionCompleted=true;},fixtureFrameTransform});
    }catch(e){
     if(transportExperiment){
      // Closing the client can reject the session while a callback is still
      // settling. Drain that callback before reading or closing SQLite.
      if(inFlight)await inFlight.catch(()=>{});
      useProvider(deny);
      const pending=guard.snapshot().session_seals.find(s=>s.slot===row.id&&s.status==='PENDING');
      if(pending)guard.failSession(row.id,observedSessionId,'SESSION_VERIFICATION_FAILED');
      if(!transportFault||!faultInjected)throw e;
      const reserved=fault==='disconnect-reserved',missing=fault==='receipt-unavailable',frameFault=['progress-only','late-tool'].includes(fault),snap=guard.snapshot();
      const reason=reserved?'WS_DISCONNECTED_RESERVED':missing||frameFault?'SESSION_VERIFICATION_FAILED':'WS_DISCONNECTED_SETTLED',n=reserved?4:guidedCount;
      assert.equal(snap.halted,reason);assert.equal(snap.attempts.length,n);assert.equal(fixtureCalls,n);assert.equal(sessionCompleted,missing);
      if(frameFault){assert.match(String(e.message??e),fault==='progress-only'?/TERMINAL_OUTPUT_REQUIRED/:/POST_COMPLETE_FRAME/);}else if(!missing){assert.equal(closedCode,1006);assert.match(String(e.message??e),/WS_INCOMPLETE|WS_ERROR/);}else{assert(receiptLoss);assert.equal(receiptLoss.delivered_status,404);assert.match(String(e.message??e),/404 !== 200/);}
      assert.deepEqual(snap.session_seals.map(x=>({...x})),[{slot:row.id,session:observedSessionId,status:'FAILED',reason}]);
      assert(snap.attempts.slice(0,reserved?n-1:n).every(a=>a.status==='RETURNED'&&a.charged!==null));
      if(reserved){const last=snap.attempts.at(-1);assert.equal(last.status,'FAILED_OR_AMBIGUOUS');assert.equal(last.charged,null);assert(last.reserved>0);assert(last.response&&last.response_sha);assert.match(last.error,/HALTED_DURING_DISPATCH/);}
      assert.equal(snap.slots[0].status,reserved?'FAILED_OR_AMBIGUOUS':'RETURNED');
      assert.equal(snap.slots[0].result===null,reserved);assert.equal(snap.slots.filter(s=>s.status==='HELD').length,12);
      assert(snap.slots.slice(1).every(s=>['PENDING','HELD'].includes(s.status)));
      // Read the original gateway separately. A receipt absent at the
      // verifier is not a claim that the gateway's stored record vanished.
      const receipts=[];for(let i=1;i<=12;i++){const res=await request('/project/inference/'+i);if(res.status===404)break;assert.equal(res.status,200);receipts.push(await res.json());}
      assert.equal(receipts.length,n,'TRANSPORT_RECEIPT_COUNT');
      assert.deepEqual(receipts.map(r=>r.status),Array.from({length:n},(_,i)=>reserved&&i===n-1?'FAILED':'OK'),'TRANSPORT_RECEIPT_STATUS_SEQUENCE');
      const receiptLinks=receipts.map((receipt,i)=>{
       const a=snap.attempts[i],wire=JSON.parse(a.request),nested=a.kind==='engine';
       assert.equal(receipt.request_bytes,Buffer.byteLength(a.request),'TRANSPORT_RECEIPT_BYTES');
       assert.equal(createHash('sha256').update(a.request).digest('hex'),a.request_sha,'TRANSPORT_HOST_HASH');
       if(a.status==='RETURNED'){
        const call={wire,wire_sha256:a.request_sha,response:JSON.parse(a.response)};
        assert.equal(createHash('sha256').update(a.response).digest('hex'),a.response_sha,'TRANSPORT_RESPONSE_HASH');
        verifyCaptureReceipt(receipt,call,{nested,schema:wire.response_format?.json_schema});
        return verifyThreeWayReceipt(a,call,receipt);
       }
       assert(nested&&reserved&&i===n-1);assert.equal(receipt.channel,'original-engine');assert.equal(receipt.reason,'AI_BINDING_EXCEPTION');assert.equal(receipt.usage,null);
       assert.equal(receipt.request_sha256,a.request_sha);assert.equal(receipt.schema_sha256,createHash('sha256').update(JSON.stringify(wire.response_format.json_schema)).digest('hex'));assert(typeof receipt.invocation_id==='string'&&receipt.invocation_id.length>0);
       return {status:'FAILED_ENGINE_RECEIPT_REQUEST_MATCH',request_sha256:a.request_sha,invocation_id:receipt.invocation_id};
      });
      const ids=receipts.filter(r=>r.channel==='original-engine').map(r=>r.invocation_id);assert.equal(new Set(ids).size,ids.length);
      if(missing)assert.deepEqual(receiptLoss.actual_gateway_receipt,receipts[3]);
      const reopen=new FixtureDispatchGuard(db,ledger,fixtureAuthorization(),{templates,dynamicPlannerIds,requireSessionSeal:true});try{assert.deepEqual(reopen.snapshot(),snap);}finally{reopen.close();}
      // Attempt the next scheduled direct arm against the halted guard.
      const next=ledger.rows[1];const before=guard.snapshot();let callbacks=0;
      await assert.rejects(guard.dispatch({slotId:next.id,kind:'engine',wire:cases[next.caseId].candidates[next.arm].wire},()=>{callbacks++;throw Error('UNEXPECTED_CALLBACK');}),/PILOT_HALTED/);
      assert.equal(callbacks,0);const after=guard.snapshot();assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.session_seals,before.session_seals);assert.deepEqual(after.slots,before.slots);assert.equal(after.halted,reason);
      report.status='PASS';report.transport_evidence={fault,reason,session_error:String(e.message??e),sessionCompleted,closedCode,receiptLoss,bindingCalls,fixtureCalls,boundary,receipts,receiptLinks,next_slot_callbacks:callbacks,prior_settled:reserved?n-1:n};save();
      console.log('G1_TRANSPORT_NEGATIVE_PASS '+JSON.stringify({fault,reason,sessionCompleted,closedCode,bindingCalls,fixtureCalls,attempts:n,slot_status:snap.slots[0].status,receipt_statuses:receipts.map(x=>x.status),next_slot_callbacks:callbacks,live_provider_calls:0}));return report;
     }
     if(!fault)throw e;
     assert(faultInjected,'EXPECTED_FAULT_NOT_REACHED');useProvider(deny);
     const snap=guard.snapshot(),pre=['foreign-history','foreign-all'].includes(fault),n=pre?2:fault==='wrong-action'?2:4;
     const witness=pre?'WS_EVENT_SESSION_MISMATCH':fault==='wrong-action'?'get_run_info':'G1_CONTROLLED_BINDING_EXCEPTION';
     const injected=boundary.find(x=>x.injected===fault);assert(injected&&injected.status==='REJECTED'&&injected.error.includes(witness),'EXPECTED_BOUNDARY_WITNESS');
     assert.equal(injected.callback,!pre);assert.equal(fixtureCalls,n);assert.equal(snap.attempts.length,n);
     assert.equal(snap.halted,pre?'PRE_DISPATCH_REJECTED':'DISPATCH_FAILED_OR_AMBIGUOUS');
     assert.equal(snap.slots[0].status,pre?'PRE_DISPATCH_REJECTED':'FAILED_OR_AMBIGUOUS');
     assert.equal(snap.slots[0].result,null);assert.equal(snap.slots.filter(s=>s.status==='HELD').length,12);assert.equal(snap.slots.filter(s=>s.status==='RETURNED').length,0);
     assert(snap.attempts.slice(0,pre?n:n-1).every(a=>a.status==='RETURNED'&&a.charged!==null));
     if(pre){assert(snap.preflight_rejections.some(r=>r.error.includes(witness)));}else{const last=snap.attempts.at(-1);assert.equal(last.status,'FAILED_OR_AMBIGUOUS');assert.equal(last.charged,null);assert(last.reserved>0);assert.equal(last.response===null,fault==='binding-exception');}
     assert(boundary.slice(boundary.indexOf(injected)+1).every(x=>!x.callback),'CALLBACK_AFTER_HALT');
     const receipts=[];for(let i=1;i<=12;i++){const r=await request('/project/inference/'+i);if(r.status===404)break;assert.equal(r.status,200);receipts.push(await r.json());}
     assert.equal(receipts[injected.binding-1]?.status,'FAILED');assert(receipts.slice(injected.binding-1).every(r=>r.status!=='OK'));
     const reopened=new FixtureDispatchGuard(db,ledger,fixtureAuthorization(),{templates,dynamicPlannerIds});try{assert.deepEqual(reopened.snapshot(),snap);}finally{reopened.close();}
     report.status='PASS';report.fault_evidence={fault,witness,session_error:String(e.message??e),observed_session:observedSessionId,bindingCalls,fixtureCalls,boundary,receipts,prior_settled:pre?n:n-1,held:12};save();
     console.log('G1_BOUNDARY_NEGATIVE_PASS '+JSON.stringify({fault,bindingCalls,fixtureCalls,attempts:n,halt:snap.halted,prior_settled:pre?n:n-1,receipt_statuses:receipts.map(x=>x.status),live_provider_calls:0}));return report;
    }
    assert(!fault,'EXPECTED_WS_FAILURE');
    useProvider(deny);
    const attempts=guard.snapshot().attempts.filter(a=>a.slot===row.id);
    assert.equal(attempts.length,guidedCount);assert.equal(result.merlin.session_id,observedSessionId);
    const receiptLinks=[];
    for(const [i,a] of attempts.entries()){assert.equal(a.request_sha,result.calls[i].wire_sha256);assert.deepEqual(JSON.parse(a.response),result.calls[i].response);receiptLinks.push(verifyThreeWayReceipt(a,result.calls[i],result.receipts[i]));}
    assert.equal(receiptLinks.filter(x=>x.status==='HOST_CAPTURE_ENGINE_RECEIPT_MATCH').length,nestedCount);
    assert.deepEqual(attempts.map(a=>a.kind),['planner','planner','planner','engine',...(demands?['engine']:[]),'planner']);
    assert(attempts.every(a=>a.status==='RETURNED'&&a.charged!==null));
    const nestedAttempts=attempts.filter(a=>a.kind==='engine');
    const flags=nestedAttempts.map(a=>JSON.parse(JSON.parse(a.response).choices[0].message.content).feedbackInformationRequired);
    assert.deepEqual(flags,demands?[true,expectedFlag]:[false]);
    const slot=guard.snapshot().slots.find(s=>s.id===row.id);assert.equal(slot.status,'RETURNED');assert.equal(JSON.parse(slot.result).feedbackInformationRequired,expectedFlag);
    const finalTool=JSON.parse(result.calls.at(-1).wire.messages.find(m=>m.role==='tool'&&m.tool_call_id===actionIds[2]).content);
    assert.equal(finalTool.feedbackInformationRequired,expectedFlag);assert(finalTool.textContent.includes(marker));
    assert(result.merlin.output.includes(final));assert.equal(JSON.parse(attempts.at(-1).response).choices[0].message.content,final);
    if(transportExperiment){assert(sessionCompleted);assert.equal(result.merlin.terminal_verified,true);assert.equal(result.merlin.output,'<p>'+JSON.parse(attempts.at(-1).response).choices[0].message.content+'</p>\n');guard.sealSession(row.id,observedSessionId,quoteBroker?{result:{...result.merlin,tools:result.merlin.verified_trace},requests:result.requests,receipts:result.receipts,events:result.tool_results}:null);}
    report.ws.push({actionIds,caseId:row.caseId,slot:row.id,session:result.merlin.session_id,receipts:result.receipts.length,receiptLinks,marker,final,flags,feedback_requests:result.requests.filter(m=>m.type==='feedback_request').length,terminality:{attempts:'RETURNED',slot:'RETURNED',session:'COMPLETED',feedbackInformationRequired:expectedFlag,evidence_resolution:expectedFlag?'UNRESOLVED_FEEDBACK':'NO_PENDING_FEEDBACK_FLAG',semantic_accuracy:'not_measured'}});offset+=guidedCount;
   }else{
    const packet=c.candidates[row.arm];
    const result=await guard.dispatch({slotId:row.id,kind:'engine',wire:packet.wire,context},async reserved=>{
     fixtureCalls++;const stored=guard.snapshot().attempts.find(a=>a.id===reserved.attempt_id);assert.equal(stored.status,'RESERVED');assert.equal(stored.request_sha,reserved.request_sha256);
     assert.equal(reserved.request_sha256,packet.wire_sha256);
     // Independent fixture text; not a replayed historical LLM response.
     return JSON.stringify({model:POLICY.model,usage:{prompt_tokens:50,completion_tokens:20,total_tokens:70},choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({response:'CONTROLLED_DIRECT_'+randomUUID(),feedbackInformationRequired:false})}}]});
    });report.direct.push({slot:row.id,attempt_id:result.attempt_id});save();
   }
  }
  const snap=guard.snapshot();assert.equal(bindingCalls,2*guidedCount);assert.equal(fixtureCalls,2*guidedCount+4);assert.equal(snap.attempts.length,2*guidedCount+4);assert.equal(snap.slots.filter(x=>x.status==='RETURNED').length,6);assert.equal(snap.slots.filter(x=>x.status==='HELD').length,12);assert.equal(snap.halted,null);
  assert.equal(snap.preflight_rejections.length,0);assert.equal(snap.attempt_history.length,2*guidedCount);
  assert.equal((await request('/project/inference/'+(2*guidedCount+1))).status,404);
  assert.deepEqual(report.history.map(x=>x.linked_actions),[0,1,2,3,0,1,2,3]);
  if(transportExperiment)assert.equal(snap.session_seals.filter(s=>s.status==='VERIFIED').length,2);
  if(quoteBroker){assert.equal(snap.transport_receipts.length,snap.attempts.length);for(const [i,a] of snap.attempts.entries()){const r=snap.transport_receipts[i],wire=JSON.parse(a.request);assert.equal(r.attempt_id,a.id);assert.equal(r.request_sha256,a.request_sha);assert.deepEqual(JSON.parse(r.body),{...wire,model:POLICY.model});assert.equal(createHash('sha256').update(r.body).digest('hex'),r.body_sha256);assert.equal(r.status,'OBSERVED');assert.equal(r.http_status,200);assert.equal(r.response,a.response);assert.equal(r.response_sha256,a.response_sha);assert.equal(r.response_bytes,Buffer.byteLength(a.response));assert.equal(a.reserved,quotedReserve(wire));assert.equal(a.charged,quotedUsage(JSON.parse(a.response).usage,wire));}console.log('G1_QUOTE_WS_PASS '+JSON.stringify({attempts:snap.attempts.length,receipts:snap.transport_receipts.length,charged_nano_usd:snap.attempts.reduce((n,a)=>n+a.charged,0),live_provider_calls:0}));}
  report.status='PASS';save();
  console.log('C1_GUARDED_WS_PASS '+JSON.stringify({feedback_variant:feedbackVariant,dynamic_planner_ids:dynamicPlannerIds,ws_sessions:2,binding_calls:bindingCalls,fixture_calls:fixtureCalls,direct:4,slots:6,held:12,linked_actions:report.history.map(x=>x.linked_actions),engine_three_way_matches:report.ws.flatMap(x=>x.receiptLinks).filter(x=>x.status==='HOST_CAPTURE_ENGINE_RECEIPT_MATCH').length,planner_full_wire_matches:report.history.length,live_provider_calls:0}));
 }catch(e){report.status='FAIL';report.error=String(e.stack??e);save();throw e;}finally{useProvider(deny);guard.close();}
}
