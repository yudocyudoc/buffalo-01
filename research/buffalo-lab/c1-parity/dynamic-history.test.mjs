import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyDynamicPlannerWire} from './dispatch-history.mjs';
const session='sess_'+'1'.repeat(32),foreign='sess_'+'2'.repeat(32);
function sample(){
 const old={id:'capture-1',type:'function',function:{name:'get_run_info',arguments:'{}'}};
 const action={...old,id:'fresh-action',function:{name:'get_run_info',arguments:'{ }'}};
 const template={messages:[{role:'system',content:'fixed'},{role:'user',content:'question'},{role:'assistant',content:'',tool_calls:[old]},{role:'tool',tool_call_id:old.id,content:'old'}],tools:[],stream:false};
 const wire=structuredClone(template);wire.messages[2].tool_calls=[action];wire.messages[3].tool_call_id=action.id;wire.messages[3].content='new';
 const prior=[{kind:'planner',response:JSON.stringify({choices:[{message:{tool_calls:[action]}}]})}];
 const events=[{type:'tool_call_completed',sessionId:session,callId:action.id,toolName:action.function.name,isError:false,result:[{type:'text',text:'new'}]}];
 return {wire,template,prior,events};
}
test('dynamic wire accepts only validated action and current session text',()=>{
 const {wire,template,prior,events}=sample();
 assert.equal(verifyDynamicPlannerWire(wire,template,prior,events,session).linked_tools,1);
 assert.throws(()=>verifyDynamicPlannerWire(wire,template,prior,events,null),/WS_EVENT_SESSION_REQUIRED/);
 const foreignEvents=structuredClone(events);foreignEvents[0].sessionId=foreign;
 assert.throws(()=>verifyDynamicPlannerWire(wire,template,prior,foreignEvents,session),/WS_EVENT_SESSION_MISMATCH/);
 const wrongName=structuredClone(events);wrongName[0].toolName='get_variable_data';
 assert.throws(()=>verifyDynamicPlannerWire(wire,template,prior,wrongName,session),/WS_TOOL_NAME_MISMATCH/);
 const stale=structuredClone(wire);stale.messages[3].content='old';
 assert.throws(()=>verifyDynamicPlannerWire(stale,template,prior,events,session),/FROZEN_PLANNER_WIRE_MISMATCH/);
 const changed=structuredClone(wire);changed.messages[0].content='changed';
 assert.throws(()=>verifyDynamicPlannerWire(changed,template,prior,events,session),/FROZEN_PLANNER_WIRE_MISMATCH/);
});
