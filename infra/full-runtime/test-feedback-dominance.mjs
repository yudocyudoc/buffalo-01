import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {acquireDominanceFeedback,dominanceTitle} from './feedback-dominance-source.mjs';
import {verifyDominanceGeometry} from './feedback-dominance-geometry.mjs';
import {validateTemplateSvg} from './template-svg.mjs';
import {openModelLab} from './model-lab-client.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';
import {digest} from './provider-wire.mjs';
import {session} from './test-session.mjs';
export async function exerciseFeedbackDominance(request,other,key,useProvider,state){
 const id=state.runIds[1],source=await acquireDominanceFeedback(request,id),lab=await openModelLab(request);
 assert.equal(source.time.length,401);assert.equal(source.names.length,3);assert.deepEqual(lab.identity(),source.identity);
 await assert.rejects(acquireDominanceFeedback(other,id),/NATIVE_RUN_UNAVAILABLE/);
 const options={timeUnits:source.timeUnits,seriesUnits:{},width:800,height:600};
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},source.identity);
 let turn=0,filePath='/session/feedback.json',frame=null,acquisitions=0,geometry;
 const args=()=>({type:'feedback_dominance',filePath,variables:source.names,title:dominanceTitle,usePython:true,useAICustom:false,options});
 const actions=[()=>['create_visualization',args()],()=>['get_feedback_information',{runIds:[id]}],
  ()=>['create_visualization',{...args(),useAICustom:true}],()=>['create_visualization',args()],()=>['create_visualization',args()]];
 useProvider((model,wire)=>{
  assert(!wire.response_format);assert(wire.tools.some(t=>t.function.name==='create_visualization'));
  if(turn){const reply=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='dominance-'+turn);assert(reply);
   if(turn===1||turn===5)assert.match(reply.content,/BUFFALO_VIZ_SOURCE_NOT_ACQUIRED/);
   if(turn===2){filePath=JSON.parse(reply.content).filePath;assert.match(filePath,/feedback\.json$/);}
   if(turn===3)assert.match(reply.content,/BUFFALO_VIZ_TEMPLATE_ONLY/);
   if(turn===4)assert.match(reply.content,/Created feedback_dominance SVG visualization/);
  }
  const message={role:'assistant'};
  if(turn<actions.length){const [name,a]=actions[turn++]();message.tool_calls=[{type:'function',id:'dominance-'+turn,function:{name,arguments:JSON.stringify(a)}}];}
  else message.content='Controlled fixture received the native full-grid loop influence chart.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:source.model,journal,deadline:Date.now()+180000,scenario:{
  message:'Use the stored native feedback to plot relative loop influence within its single partition. Exercise source, custom code and replay denials.',
  readOnly:true,requireTerminal:true,
  async clientRequest(m,model){assert.deepEqual(model,source.model);assert.equal(m.type,'feedback_request');assert.deepEqual(m.runIds,[id]);
   acquisitions++;return {runIds:[id],feedbackContent:structuredClone(source.content)};},
  onVisualization(m){assert.equal(frame,null);assert.equal(m.title,dominanceTitle);validateTemplateSvg(m.data);
   geometry=verifyDominanceGeometry(m.data,source);assert.deepEqual(geometry,{polygons:3,vertices:2412,samples:401});frame=m;},
  verify(model,trace){assert.deepEqual(model,source.model);assert(frame);assert.equal(acquisitions,1);
   assert.deepEqual(trace.filter(t=>t.event==='tool_call_completed'&&t.name==='create_visualization').map(t=>t.isError),[true,true,false,true]);}
 }});
 assert.equal(turn,5);assert.deepEqual(await acquireDominanceFeedback(request,id),source);assert.deepEqual((await openModelLab(request)).identity(),source.identity);
 const history=await recoverHistoricalMessages(request,journal.conversationId);assert(history.some(m=>m.type==='agent_text'));
 const receipt={kind:'original_feedback_dominance_control_v1',provider:'controlled',source,frame,svg_sha256:await digest(frame.data),
  geometry,journal_id:journal.conversationId,turn_id:journal.turnId,commercial_calls:0};
 if(process.env.FULL_VISUALIZATION_REPORT)writeFileSync(process.env.FULL_VISUALIZATION_REPORT.replace(/visualization-comparison\.json$/,'visualization-feedback-dominance.json'),JSON.stringify(receipt));
 console.log('BUFFALO_B1_ORIGINAL_FEEDBACK_DOMINANCE_SVG '+JSON.stringify({run_id:id,...source.identity,evidence_sha256:source.evidence_sha256,
  svg_sha256:receipt.svg_sha256,...geometry,normalization:'absolute relative percentage, one partition',commercial_calls:0}));
 return receipt;
}
