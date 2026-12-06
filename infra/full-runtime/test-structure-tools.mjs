import assert from 'node:assert/strict';
import {openModelLab} from './model-lab-client.mjs';
import {createStructureTools,loadStructure,structureSummary} from './structure-tools.mjs';
import {session} from './test-session.mjs';

// Controlled Merlin session: the planner calls the structure tool and receives
// the server-side analysis of the session's saved revision through the original
// client tool protocol. No simulation and no commercial inference.
export async function exerciseStructureTools(request,other,key,useProvider){
 const lab=await openModelLab(request),identity=lab.identity(),client=createStructureTools(request,lab);
 const expected=structureSummary(await loadStructure(request,identity));
 let turn=0,received;
 useProvider((model,wire)=>{
  assert(!wire.response_format);
  assert(wire.tools.some(t=>t.function.name==='client_get_structure_analysis'));
  const message={role:'assistant'};
  if(turn===0){
   turn++;
   message.tool_calls=[{type:'function',id:'structure-1',function:{name:'client_get_structure_analysis',arguments:'{}'}}];
  }else{
   const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='structure-1');
   assert(result,'MISSING_STRUCTURE_RESULT');
   received=JSON.parse(result.content);
   message.content='Controlled fixture read the deterministic structure analysis of the saved revision.';
  }
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:lab.model,deadline:Date.now()+120000,scenario:{
  message:'Explain the structure of the saved model using the structure analysis tool.',
  readOnly:true,requireTerminal:true,capabilities:{tools:client.definitions},clientToolNames:client.names,clientReply:client.clientReply,
  verify(model,trace){
   assert.deepEqual(model,lab.model);
   assert(trace.some(t=>t.event==='tool_call_completed'&&t.name==='client_get_structure_analysis'&&!t.isError));
  }
 }});
 assert.deepEqual(received,expected);
 assert.equal(received.revision,identity.revision);
 assert.equal(received.model_sha256,identity.model_sha256);
 // Direct negative controls through the same adapter; no provider calls.
 const invoke=(callId,args,model=lab.model)=>client.clientReply({type:'tool_call_request',callId,toolName:'get_structure_analysis',arguments:args},model);
 const extra=await invoke('extra',{revision:1});
 assert(extra.isError);assert.match(extra.result,/STRUCTURE_INVALID_ARGUMENTS/);
 const repeat=await invoke('extra',{});
 assert(repeat.isError);assert.match(repeat.result,/STRUCTURE_CALL_ID/);
 const stale=structuredClone(lab.model);stale.variables[0].equation='999';
 const mismatch=await invoke('stale',{},stale);
 assert(mismatch.isError);assert.match(mismatch.result,/STRUCTURE_SESSION_MODEL_MISMATCH/);
 assert.equal((await other('/project/model/revisions/'+identity.revision+'/structure')).status,404);
 console.log('BUFFALO_STRUCTURE_TOOL_MERLIN '+JSON.stringify({revision:received.revision,analysis_sha256:received.analysis_sha256,net_law_classes:received.summary.net_law_classes,native_delays:received.summary.native_delays,provider:'controlled',commercial_calls:0}));
 return received;
}
