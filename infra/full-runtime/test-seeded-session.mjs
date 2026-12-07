// Controlled seeded-error session through the original WebSocket, agent and
// project persistence, with the operator's own session options. The scripted
// provider checks integration only (what each arm offers, that the tool reads
// the saved seeded revision, that an edit is saved), never reasoning.
import assert from 'node:assert/strict';
import {openModelLab} from './model-lab-client.mjs';
import {caseFor} from './remote-seeded-cases.mjs';
import {seededSessionOptions} from './remote-seeded-operator.mjs';
import {session} from './test-session.mjs';
import {groups,evaluate} from '../../evals/categories/structureConformance.js';

const TOOL='client_get_structure_analysis';
export async function exerciseSeededSession(request,key,arm,useProvider){
 const c=caseFor(arm+'-harvest-growth-r1'),test=Object.values(groups).flat().find(t=>t.name===c.test);
 assert.deepEqual(evaluate({model:c.model},test.expectations).map(f=>f.type),['Wrong growth rate']);
 const lab=await openModelLab(request,{initialModel:c.model});
 assert.equal(lab.identity().revision,1);
 const steps=arm==='structure'?[[TOOL,{}],['edit_variables',{operation:'update',data:[{name:'crypteral births',equation:'crypteral * birth_fraction'}]}]]
  :[['edit_variables',{operation:'update',data:[{name:'crypteral births',equation:'crypteral * birth_fraction'}]}]];
 const timeline=[];let turn=0,analysis=null;
 useProvider((model,wire)=>{
  assert(!wire.response_format,'SEEDED_UNEXPECTED_ENGINE_INFERENCE');
  assert.equal(wire.tools.some(t=>t.function.name===TOOL),arm==='structure','SEEDED_ARM_TOOLS');
  if(turn===0)assert(JSON.stringify(wire.messages).includes(c.message.slice(0,60)),'SEEDED_MESSAGE');
  const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='seeded-1');
  if(arm==='structure'&&result&&!analysis)analysis=JSON.parse(result.content);
  const message={role:'assistant'};
  if(turn<steps.length){
   const [name,args]=steps[turn++];
   message.tool_calls=[{type:'function',id:'seeded-'+turn,function:{name,arguments:JSON.stringify(args)}}];
  }else message.content='Controlled provider corrected the births equation.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 const options=seededSessionOptions(c,lab,request,{key,timeline,deadline:Date.now()+120000});
 await session(options);
 const final=lab.identity();
 assert.equal(final.revision,2);
 assert.deepEqual(evaluate({model:lab.model},test.expectations),[]);
 if(arm==='structure'){
  // The tool read the seeded revision: unstable growth at 1/0.05 - 1/40.
  assert.equal(analysis.revision,1);assert.equal(analysis.stocks[0].net_law.class,'linear_unstable');
  assert.equal(analysis.stocks[0].net_law.growth_rate_nominal,19.975);
  assert.deepEqual(timeline.map(t=>[t.event,t.tool??null]),[['client_reply','get_structure_analysis'],['model_saved',null]]);
 }else assert.deepEqual(timeline.map(t=>t.event),['model_saved']);
 console.log('BUFFALO_SEEDED_SESSION '+JSON.stringify({arm,revision:final.revision,timeline:timeline.map(t=>t.event),provider:'controlled'}));
}
