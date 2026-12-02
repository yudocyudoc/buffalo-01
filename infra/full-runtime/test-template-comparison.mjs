import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {openModelLab} from './model-lab-client.mjs';
import {acquireComparison} from './template-comparison.mjs';
import {validateTemplateSvg} from './template-svg.mjs';
import {digest} from './provider-wire.mjs';
import {session} from './test-session.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';

// Compare actual line vertices from the un-simplified Matplotlib SVG against
// the saved data. Shared affine plot transform inferred from the endpoints.
export function verifyVertices(svg,source){
 const lines=[];
 for(const match of svg.matchAll(/<path\b[^>]*>/g)){
  const p=match[0],d=/\bd="([^"]+)"/.exec(p)?.[1];
  if(!d)continue;
  const color=/#1f77b4\b/.test(p)?0:/#ff7f0e\b/.test(p)?1:-1;
  if(color<0)continue;
  const points=[...d.matchAll(/[ML]\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m=>[Number(m[1]),Number(m[2])]);
  if(points.length===source.rows[0].samples)lines.push({color,points});
 }
 assert.equal(lines.length,2,'VIZ_EXPECTED_TWO_FULL_GRID_PATHS');lines.sort((a,b)=>a.color-b.color);
 assert.deepEqual(lines.map(l=>l.color),[0,1]);
 const a=source.series[source.rows[0].run_id],b=source.series[source.rows[1].run_id],v=source.variable;
 const n=a.time.length,x0=lines[0].points[0][0],y0=lines[0].points[0][1];
 const sx=(lines[0].points[n-1][0]-x0)/(a.time[n-1]-a.time[0]);
 const sy=(lines[1].points[n-1][1]-lines[0].points[n-1][1])/(b[v][n-1]-a[v][n-1]);
 assert(sx>0&&sy<0);
 for(const [k,data] of [a,b].entries())for(let i=0;i<n;i++){
  const [x,y]=lines[k].points[i];
  assert(Math.abs(x-(x0+sx*(data.time[i]-a.time[0])))<0.0002,'VIZ_X_VERTEX');
  assert(Math.abs(y-(y0+sy*(data[v][i]-a[v][0])))<0.0002,'VIZ_Y_VERTEX');
 }
}
export async function exerciseTemplateComparison(request,other,key,useProvider,state){
 const lab=await openModelLab(request),identity=lab.identity(),variable='Our Weapons';
 const source=await acquireComparison(request,state.runIds,variable);
 assert.deepEqual(source.rows.map(r=>r.revision),[1,2]);assert.equal(source.rows[0].samples,401);
 assert.deepEqual(source.rows.map(r=>r.units),['missiles','missiles']);
 assert.deepEqual(source.rows.map(r=>r.timeUnits),['years','years']);
 await assert.rejects(acquireComparison(other,state.runIds,variable),/VIZ_RUN_UNAVAILABLE_404/);
 await assert.rejects(acquireComparison(request,state.runIds,'missing'),/VIZ_VARIABLE_OR_UNITS/);
 const title='Arms race - two saved revisions',options={timeUnits:source.rows[0].timeUnits,seriesUnits:{[variable]:source.rows[0].units},width:800,height:600};
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},identity);
 let turn=0,filePath,frame=null,acquisitions=0;
 const args=()=>({type:'comparison',filePath,variables:[variable],title,usePython:true,useAICustom:false,options});
 const steps=[
  ()=>['get_variable_data',{runIds:state.runIds,variableNames:[variable],detailed:true}],
  ()=>['create_visualization',{...args(),filePath:'/proc/self/environ'}],
  ()=>['create_visualization',{...args(),useAICustom:true}],
  ()=>['create_visualization',args()],
  ()=>['create_visualization',args()]
 ];
 useProvider((model,wire)=>{
  assert(!wire.response_format);
  assert(wire.tools.some(t=>t.function.name==='create_visualization'));
  assert(!wire.tools.some(t=>t.function.name==='draw_causal_loop_diagram'));
  if(turn){
   const reply=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='viz-'+turn);
   assert(reply,'VIZ_TOOL_RESULT_MISSING');
   if(turn===1){filePath=JSON.parse(reply.content).filePath;assert.match(filePath,/variable_data_\d+\.json$/);}
   if(turn===2||turn===5)assert.match(reply.content,/BUFFALO_VIZ_SOURCE_NOT_ACQUIRED/);
   if(turn===3)assert.match(reply.content,/BUFFALO_VIZ_TEMPLATE_ONLY/);
   if(turn===4)assert.match(reply.content,/Created comparison SVG visualization/);
  }
  const message={role:'assistant'};
  if(turn<steps.length){
   const [name,a]=steps[turn++]();
   message.tool_calls=[{type:'function',id:'viz-'+turn,function:{name,arguments:JSON.stringify(a)}}];
  }else message.content='Controlled fixture received the comparison chart and observed denied rendering requests.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:lab.model,journal,deadline:Date.now()+180000,scenario:{
  message:'Compare Our Weapons in the two saved revisions using the original deterministic comparison chart. Exercise negative source, custom code and replay controls.',
  readOnly:true,requireTerminal:true,
  async clientRequest(m,model){
   assert.deepEqual(model,lab.model);assert.equal(m.type,'get_variable_data');
   assert.deepEqual(m.runIds,state.runIds);assert.deepEqual(m.variableNames,[variable]);assert.equal(m.detailed,true);
   acquisitions++;return structuredClone(source.series);
  },
  onVisualization(m){
   assert.equal(frame,null,'VIZ_UNEXPECTED_EXTRA_FRAME');assert.equal(m.title,title);
   assert.match(m.visualizationId,/^viz_\d+_[a-z0-9]+$/);assert(Number.isFinite(Date.parse(m.timestamp)));
   validateTemplateSvg(m.data);verifyVertices(m.data,source);
   assert(m.data.includes('Time (years)')&&m.data.includes('Our Weapons (missiles)'));
   for(const id of state.runIds)assert(m.data.includes(id),'VIZ_LEGEND_RUN_ID');
   frame=m;
  },
  verify(model,trace){
   assert.deepEqual(model,lab.model);assert(frame);assert.equal(acquisitions,1);
   const completed=trace.filter(t=>t.event==='tool_call_completed'&&t.name==='create_visualization');
   assert.deepEqual(completed.map(t=>t.isError),[true,true,false,true]);
  }
 }});
 assert.equal(turn,5);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 assert.deepEqual(await acquireComparison(request,state.runIds,variable),source);
 const history=await recoverHistoricalMessages(request,journal.conversationId);assert(history.some(m=>m.type==='agent_text'));
 const receipt={kind:'original_template_comparison_control_v1',provider:'controlled',source,svg_sha256:await digest(frame.data),frame,journal_id:journal.conversationId,commercial_calls:0};
 if(process.env.FULL_VISUALIZATION_REPORT)writeFileSync(process.env.FULL_VISUALIZATION_REPORT,JSON.stringify(receipt));
 console.log('BUFFALO_B1_ORIGINAL_COMPARISON_SVG_RECEIVED '+JSON.stringify({visualization_id:frame.visualizationId,svg_sha256:receipt.svg_sha256,series_sha256:source.series_sha256,runs:source.rows,verified_vertices:802,commercial_calls:0}));
}
