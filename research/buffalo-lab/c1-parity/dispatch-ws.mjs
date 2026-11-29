// Actual isolated WS and original gateways; all AI binding calls cross the
// host guard. No real provider, no simulation reruns. Direct arms bypass WS
// by design and use the exact frozen candidate requests.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PINS,POLICY} from './semantic-live-plan.mjs';
import {prepareAcceptedCase,SOURCE} from './semantic-packets.mjs';
import {FixtureDispatchGuard,fixtureAuthorization} from './semantic-dispatch-guard.mjs';
import {exerciseSemanticCapture} from './semantic-capture-ws.mjs';
import {verifyThreeWayReceipt} from './dispatch-history.mjs';
export async function exerciseGuardedWs(request,key,useProvider,input,out){
 mkdirSync(out,{recursive:true});
 const read=(file,hash,name)=>{const path=join(input,file);assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),hash);return JSON.parse(execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024}));};
 const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
 const families=read('families.zip',SOURCE.archive_sha256,'c1-parity-families-false-false-false-false-false-false-false-true.json');
 const familiesFile=join(out,'families.json');writeFileSync(familiesFile,JSON.stringify(families));
 const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
 const db=join(out,'pilot.sqlite'),guard=new FixtureDispatchGuard(db,ledger,fixtureAuthorization(),{templates:Object.fromEntries(Object.entries(cases).map(([id,c])=>[id,c.calls]))});
 const report={contract:'BUFFALO_GUARDED_WS_FIXTURE_V1',status:'PENDING',origin:'controlled_fixture',live_provider_calls:0,live_provider_calls_basis:'loopback-only namespace; controlled fixture; no commercial transport',ws:[],direct:[],history:[]};
 const save=()=>{report.ledger=guard.snapshot();writeFileSync(join(out,'guarded-ws-report.json'),JSON.stringify(report,null,2)+'\n');};save();
 let offset=0,bindingCalls=0,fixtureCalls=0;
 // No implicit fallback at the binding boundary, including between sessions.
 const deny=()=>{throw Error('UNBOUND_FIXTURE_DISPATCH')};useProvider(deny);
 try{
  for(const row of ledger.rows.filter(r=>r.phase==='pilot')){
   const c=cases[row.caseId],p=await prepareAcceptedCase(families,row.caseId);
   assert.equal(p.evidence_sha256,row.evidence_sha256);
   const context={caseId:p.caseId,evidence_sha256:p.evidence_sha256,question:p.question,ids:p.ids,names:p.names,manifest:p.manifest,behavior:p.behavior,feedbacks:p.feedbacks};
   if(row.arm==='merlin_guided'){
    const marker='GUARDED_ILE_'+randomUUID(),final='GUARDED_FINAL_'+randomUUID();
    const toolEvents=[];
    const runInfo={runs:p.selected.map(s=>({id:s.id,name:'Simlin revision '+s.run.revision,variables:Object.keys(s.run.series).filter(k=>k!=='time')}))};
    const result=await exerciseSemanticCapture(request,key,provider=>{
     useProvider(async(model,wire)=>{
      bindingCalls++;assert.equal(model,POLICY.model);
      const kind=wire.response_format?'engine':'planner';
      const prior=guard.snapshot().attempts.filter(a=>a.slot===row.id);
      if(kind==='planner'){
       const expected=prior.filter(a=>a.kind==='planner').length;
       // WS tool-completion delivery can lag behind the binding request.
       // Wait only for this session's observed events, never replay old results.
       const until=Date.now()+2000;while(toolEvents.length<expected&&Date.now()<until)await new Promise(r=>setTimeout(r,5));
      }
      const result=await guard.dispatch({slotId:row.id,kind,wire,context},async packet=>{
       fixtureCalls++;const stored=guard.snapshot().attempts.find(a=>a.id===packet.attempt_id);assert.equal(stored.status,'RESERVED');assert.equal(stored.request,packet.request);assert.equal(stored.request_sha,packet.request_sha256);
       return JSON.stringify(await provider(model,JSON.parse(packet.request)));
      },{history:{runInfo,events:structuredClone(toolEvents)}});
      if(kind==='planner')report.history.push({slot:row.id,seq:prior.length+1,...result.history});save();return result.response;
     });
    },join(out,'ws-'+row.caseId+'.json'),familiesFile,row.caseId,{receiptOffset:offset,marker,final,onToolCompleted:event=>toolEvents.push(structuredClone(event))});
    useProvider(deny);
    const attempts=guard.snapshot().attempts.filter(a=>a.slot===row.id);
    assert.equal(attempts.length,6);
    const receiptLinks=[];
    for(const [i,a] of attempts.entries()){assert.equal(a.request_sha,result.calls[i].wire_sha256);assert.deepEqual(JSON.parse(a.response),result.calls[i].response);receiptLinks.push(verifyThreeWayReceipt(a,result.calls[i],result.receipts[i]));}
    assert.equal(receiptLinks.filter(x=>x.status==='HOST_CAPTURE_ENGINE_RECEIPT_MATCH').length,2);
    assert(result.merlin.output.includes(final));assert.equal(JSON.parse(attempts.at(-1).response).choices[0].message.content,final);
    report.ws.push({caseId:row.caseId,slot:row.id,session:result.merlin.session_id,receipts:result.receipts.length,receiptLinks,marker,final});offset+=6;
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
  const snap=guard.snapshot();assert.equal(bindingCalls,12);assert.equal(fixtureCalls,16);assert.equal(snap.attempts.length,16);assert.equal(snap.slots.filter(x=>x.status==='RETURNED').length,6);assert.equal(snap.slots.filter(x=>x.status==='HELD').length,12);assert.equal(snap.halted,null);
  assert.equal(snap.preflight_rejections.length,0);assert.equal(snap.attempt_history.length,12);
  assert.equal((await request('/project/inference/13')).status,404);
  assert.deepEqual(report.history.map(x=>x.linked_actions),[0,1,2,3,0,1,2,3]);
  report.status='PASS';save();
  console.log('C1_GUARDED_WS_PASS '+JSON.stringify({ws_sessions:2,binding_calls:bindingCalls,fixture_calls:fixtureCalls,direct:4,slots:6,held:12,linked_actions:report.history.map(x=>x.linked_actions),engine_three_way_matches:report.ws.flatMap(x=>x.receiptLinks).filter(x=>x.status==='HOST_CAPTURE_ENGINE_RECEIPT_MATCH').length,planner_full_wire_matches:report.history.length,live_provider_calls:0}));
 }catch(e){report.status='FAIL';report.error=String(e.stack??e);save();throw e;}finally{useProvider(deny);guard.close();}
}
