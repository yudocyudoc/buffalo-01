import test from 'node:test';
import assert from 'node:assert/strict';
import {POLICY,PINS,schedule,makeLedger,validateGuidedPlanner,checkWire} from './semantic-live-plan.mjs';
test('fixed schedule has all arms once per case, bounded pilot and remaining, no authorization',()=>{
 const rows=schedule();assert.equal(rows.length,18);assert.deepEqual([...new Set(rows.filter(r=>r.phase==='pilot').map(r=>r.caseId))],['A','E']);
 assert(rows.every(r=>r.status==='NOT_AUTHORIZED'));assert.equal(rows.reduce((n,r)=>n+r.max_calls,0),48);
 const cases=PINS.map(p=>({...p,guided_template_sha256:'a'.repeat(64),candidates:Object.fromEntries(['ile_direct_full_feedback','ile_system_ablation'].map(a=>[a,{wire_sha256:'b'.repeat(64),bytes:100}]))}));
 const l=makeLedger(cases);assert.equal(l.execution,'DISABLED');assert.equal(l.authorization,null);assert.deepEqual(l.attempts,[]);assert.equal(l.live_provider_calls,0);
 assert.equal(l.pilot_max_completion_tokens,81920);assert.equal(l.max_completion_tokens_total,245760);
 assert.equal(l.plan_sha256,makeLedger(cases).plan_sha256);
 cases[0].evidence_sha256='x';assert.throws(()=>makeLedger(cases));
});
test('guided route checks actual planner result, refuses wrong tool, pair, prompt, multiplicity and early stop',()=>{
 const p={ids:['a','b'],names:['X'],question:'Compare.'};
 const actions=[['get_run_info',{}],['get_variable_data',{runIds:p.ids,variableNames:p.names,detailed:false}],['discuss_model_across_runs',{prompt:p.question,difficulty:'normal',runName:'b',parameters:{runIds:p.ids}}]];
 const response=(name,args)=>({choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'t',type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
 const final={choices:[{finish_reason:'stop',message:{role:'assistant',content:'Answer.'}}]};
 for(const [i,[name,args]] of actions.entries())validateGuidedPlanner(response(name,args),i,p);
 validateGuidedPlanner(final,3,p);
 assert.throws(()=>validateGuidedPlanner(final,0,p));assert.throws(()=>validateGuidedPlanner(response('run_model',{}),0,p));
 assert.throws(()=>validateGuidedPlanner(response(actions[1][0],{...actions[1][1],runIds:['b','a']}),1,p));
 assert.throws(()=>validateGuidedPlanner(response(actions[2][0],{...actions[2][1],prompt:'different'}),2,p));
 const two=response(...actions[0]);two.choices[0].message.tool_calls.push(two.choices[0].message.tool_calls[0]);assert.throws(()=>validateGuidedPlanner(two,0,p));
});
test('wire policy checks output ceilings, no thinking and byte cap',()=>{
 const wire={messages:[{role:'user',content:'Question'}],max_completion_tokens:2048,stream:false,chat_template_kwargs:{enable_thinking:false}};
 checkWire(wire,false);assert.throws(()=>checkWire(wire,true));assert.throws(()=>checkWire({...wire,max_completion_tokens:8192},false));
 assert.throws(()=>checkWire({...wire,chat_template_kwargs:{enable_thinking:true}},false));
 assert.throws(()=>checkWire({...wire,messages:[{role:'user',content:'x'.repeat(131072)}]},false));
 checkWire({...wire,max_completion_tokens:8192,response_format:{type:'json_schema'}},true);
});
