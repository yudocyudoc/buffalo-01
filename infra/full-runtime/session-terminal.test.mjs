import test from 'node:test';
import assert from 'node:assert/strict';
import {readSession} from './session-client.mjs';
const id='sess_'+'1'.repeat(32),names=['get_run_info','get_variable_data','discuss_model_across_runs'],marker='terminal';
class Socket extends EventTarget{
 sent=[];send(raw){this.sent.push(JSON.parse(raw));}close(){}
 frame(m){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({sessionId:id,...m})}));}
 end(){const e=new Event('close');Object.defineProperty(e,'code',{value:1000});this.dispatchEvent(e);}
}
async function exercise({progressOnly=false,late=false,early=false,progressAfter=false,strict=true,clientReply=null}={}){
 const ws=new Socket(),tools=[];
 const result=readSession(ws,{key:'fixture',mode:'sfd',agent:'merlin',model:{},edit:true,tools,deadline:Date.now()+2000,scenario:{readOnly:true,message:'fixture',requireTerminal:strict,clientReply,verify(_,trace){assert.deepEqual(trace.filter(t=>t.event==='tool_call_completed').map(t=>t.name),names);}}});
 ws.frame({type:'session_created'});ws.frame({type:'session_ready',availableAgents:['athena_SFD','merlin','socrates','themis'].map(id=>({id,supportedModes:['sfd'],supportedProviders:[{id:'cloudflare'}]}))});ws.frame({type:'agent_selected',agentId:'merlin'});
 if(clientReply)ws.frame({type:'feedback_request',requestId:'requested-feedback',runIds:['unknown']});
 const completed=names.map((toolName,i)=>({type:'tool_call_completed',toolName,callId:'call-'+i,isError:false}));
 for(const [i,m] of completed.entries()){ws.frame({...m,type:'tool_call_notification'});ws.frame(m);}
 if(early)ws.frame(completed[2]);
 ws.frame({type:'agent_text',content:marker,isThinking:false,isProgress:progressOnly});
 if(progressAfter)ws.frame({type:'agent_text',content:'other progress',isProgress:true,isThinking:false});
 ws.frame({type:'agent_complete',status:'success'});if(late)ws.frame(completed[2]);ws.end();
 const terminal=await result;
 if(clientReply)assert.deepEqual(ws.sent.find(m=>m.type==='tool_call_response'),{
  type:'tool_call_response',sessionId:id,callId:'requested-feedback',result:'Unknown saved run',isError:true
 });
 return terminal;
}
test('terminal route: normal close and verified trace',async()=>{const r=await exercise();assert.equal(r.output,marker);assert.equal(r.terminal_verified,true);assert.equal(r.tools.length,6);});
test('progress-only rejected at completion',async()=>assert.rejects(exercise({progressOnly:true}),/TERMINAL_OUTPUT_REQUIRED/));
test('late duplicate after agent_complete rejected',async()=>assert.rejects(exercise({late:true}),/POST_COMPLETE_FRAME/));
test('early duplicate rejected by trace verifier',async()=>assert.rejects(exercise({early:true}),/Expected values to be strictly deep-equal/));
test('progress cannot overwrite terminal output',async()=>{const r=await exercise({progressAfter:true});assert.equal(r.output,marker);});
test('legacy behavior reproduced in non-strict mode (not eligible for seal)',async()=>{const a=await exercise({progressOnly:true,strict:false}),b=await exercise({late:true,strict:false});assert.equal(a.output,marker);assert.equal(b.tools.length,7);assert.equal(a.terminal_verified,undefined);assert.equal(b.terminal_verified,undefined);});
test('a native client tool error is returned to the agent and the session can finish',async()=>{
 const terminal=await exercise({clientReply(message){
  assert.deepEqual(message.runIds,['unknown']);
  return {result:'Unknown saved run',isError:true};
 }});
 assert.equal(terminal.terminal_verified,true);
});
