import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {openModelLab} from './model-lab-client.mjs';
import {acquireSingleRun} from './single-run-visualization.mjs';
import {verifyTimeSeries,verifyPhasePortrait} from './single-run-geometry.mjs';
import {validateTemplateSvg} from './template-svg.mjs';
import {digest} from './provider-wire.mjs';
import {session} from './test-session.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';
export async function exerciseSingleRunVisualizations(request,other,key,useProvider,state){
 const lab=await openModelLab(request),identity=lab.identity(),variables=['Our Weapons','Their Weapons'],id=state.runIds[1];
 const source=await acquireSingleRun(request,id,variables);
 assert.equal(source.revision,2);assert.equal(source.samples,401);
 await assert.rejects(acquireSingleRun(other,id,variables),/VIZ_RUN_UNAVAILABLE_404/);
 await assert.rejects(acquireSingleRun(request,id,[variables[0],'missing']),/VIZ_SINGLE_VARIABLE/);
 const titles=['Arms race - stocks over time','Phase Portrait: Their Weapons vs Our Weapons'];
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},identity);
 const options={timeUnits:source.timeUnits,seriesUnits:source.units,width:800,height:600},frames=[];
 let turn=0,filePath,acquisitions=0;
 const data=()=>['get_variable_data',{runIds:[id],variableNames:variables,detailed:true}];
 const args=(type,title)=>({type,title,filePath,variables,usePython:true,useAICustom:false,options});
 const steps=[data,()=>['create_visualization',args('comparison',titles[0])],()=>['create_visualization',args('time_series',titles[0])],data,()=>['create_visualization',{...args('phase_portrait',titles[1]),variables:[...variables].reverse()}],()=>['create_visualization',args('phase_portrait',titles[1])],()=>['create_visualization',args('phase_portrait',titles[1])]];
 useProvider((model,wire)=>{
  assert(!wire.response_format);assert(wire.tools.some(t=>t.function.name==='create_visualization'));
  if(turn){
   const reply=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='single-'+turn);assert(reply);
   if([1,4].includes(turn)){filePath=JSON.parse(reply.content).filePath;assert.match(filePath,/variable_data_\d+\.json$/);}
   if([2,5].includes(turn))assert.match(reply.content,/BUFFALO_VIZ_TEMPLATE_ONLY/);
   if(turn===3)assert.match(reply.content,/Created time_series SVG visualization/);
   if(turn===6)assert.match(reply.content,/Created phase_portrait SVG visualization/);
   if(turn===7)assert.match(reply.content,/BUFFALO_VIZ_SOURCE_NOT_ACQUIRED/);
  }
  const message={role:'assistant'};
  if(turn<steps.length){const [name,a]=steps[turn++]();message.tool_calls=[{type:'function',id:'single-'+turn,function:{name,arguments:JSON.stringify(a)}}];}
  else message.content='Controlled fixture received both single-run template visualizations.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:lab.model,journal,deadline:Date.now()+180000,scenario:{
  message:'Plot both stocks of the saved second revision against time, then draw a phase portrait with Our Weapons on X and Their Weapons on Y. Exercise scope and replay denials.',
  readOnly:true,requireTerminal:true,
  async clientRequest(m,model){
   assert.deepEqual(model,lab.model);assert.equal(m.type,'get_variable_data');assert.deepEqual(m.runIds,[id]);assert.deepEqual(m.variableNames,variables);assert.equal(m.detailed,true);
   acquisitions++;return structuredClone(source.series);
  },
  onVisualization(m){
   assert(frames.length<2);assert.equal(m.title,titles[frames.length]);assert.match(m.visualizationId,/^viz_\d+_[a-z0-9]+$/);
   validateTemplateSvg(m.data);
   if(!frames.length)assert.equal(verifyTimeSeries(m.data,source),802);
   else assert.deepEqual(verifyPhasePortrait(m.data,source),{vertices:401,markers:401});
   frames.push(m);
  },
  verify(model,trace){
   assert.deepEqual(model,lab.model);assert.equal(frames.length,2);assert.equal(acquisitions,2);
   assert.deepEqual(trace.filter(t=>t.event==='tool_call_completed'&&t.name==='create_visualization').map(t=>t.isError),[true,false,true,false,true]);
  }
 }});
 assert.equal(turn,7);assert.deepEqual(await acquireSingleRun(request,id,variables),source);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 const history=await recoverHistoricalMessages(request,journal.conversationId);assert(history.some(m=>m.type==='agent_text'));
 const records=await Promise.all(frames.map(async(frame,i)=>({type:i===0?'time_series':'phase_portrait',frame,svg_sha256:await digest(frame.data)})));
 const receipt={kind:'original_single_run_templates_control_v1',provider:'controlled',source,records,journal_id:journal.conversationId,turn_id:journal.turnId,commercial_calls:0};
 if(process.env.FULL_VISUALIZATION_REPORT)writeFileSync(process.env.FULL_VISUALIZATION_REPORT.replace(/visualization-comparison\.json$/,'visualization-single-run.json'),JSON.stringify(receipt));
 console.log('BUFFALO_B1_ORIGINAL_SINGLE_RUN_TEMPLATES '+JSON.stringify({run_id:id,revision:source.revision,series_sha256:source.series_sha256,svg_sha256:records.map(r=>r.svg_sha256),time_series_vertices:802,phase_vertices:401,phase_markers:401,commercial_calls:0}));
 return receipt;
}
