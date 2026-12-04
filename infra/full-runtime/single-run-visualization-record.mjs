// Atomic pair from one completed turn. Existing comparison records are unchanged.
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
import {acquireSingleRun} from './single-run-visualization.mjs';
import {verifyTimeSeries,verifyPhasePortrait} from './single-run-geometry.mjs';
import {validateTemplateSvg} from './template-svg.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const keys=(x,n)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function validFrame(f){
 return keys(f,['sessionId','visualizationId','title','timestamp','format','data'])&&typeof f.sessionId==='string'&&/^sess_[a-f0-9]{32}$/.test(f.sessionId)&&typeof f.visualizationId==='string'&&/^viz_\d{1,16}_[a-z0-9]{1,32}$/.test(f.visualizationId)&&text(f.title,160)&&text(f.timestamp,64)&&Number.isFinite(Date.parse(f.timestamp))&&f.format==='svg'&&typeof f.data==='string';
}
export function validSingleRunRecord(r){
 if(!keys(r,['kind','artifact_id','conversation_id','turn_id','source','records'])||r.kind!=='single_run_templates_svg_v1'||!id(r.artifact_id)||!id(r.conversation_id)||!id(r.turn_id))return false;
 const s=r.source;
 if(!keys(s,['run_id','revision','model_sha256','run_sha256','variables','units','timeUnits','samples','series_sha256'])||!id(s.run_id)||!Number.isSafeInteger(s.revision)||s.revision<=0||!hash(s.model_sha256)||!hash(s.run_sha256)||!hash(s.series_sha256)||!Array.isArray(s.variables)||s.variables.length!==2||new Set(s.variables).size!==2||!s.variables.every(v=>text(v,256)&&v!=='time')||!keys(s.units,s.variables)||!s.variables.every(v=>text(s.units[v],64))||s.units[s.variables[0]]!==s.units[s.variables[1]]||!text(s.timeUnits,64)||!Number.isInteger(s.samples)||s.samples<2||s.samples>401)return false;
 if(!Array.isArray(r.records)||r.records.length!==2||!r.records.every((x,i)=>keys(x,['type','frame','svg_sha256'])&&x.type===['time_series','phase_portrait'][i]&&validFrame(x.frame)&&hash(x.svg_sha256)))return false;
 const [a,b]=r.records.map(x=>x.frame);
 return a.sessionId===b.sessionId&&a.visualizationId!==b.visualizationId&&Date.parse(a.timestamp)<=Date.parse(b.timestamp);
}
export async function verifySingleRunRecord(request,r){
 require(validSingleRunRecord(r),'VIZ_RECORD_SHAPE');
 const source=await acquireSingleRun(request,r.source.run_id,r.source.variables);
 const {series,...identity}=source;
 require(same(identity,r.source),'VIZ_SOURCE_IDENTITY');
 const turnResponse=await request('/project/conversations/'+r.conversation_id+'/turns/'+r.turn_id);
 require(turnResponse.status===200,'VIZ_TURN_UNAVAILABLE_'+turnResponse.status);
 const turn=await turnResponse.json(),completed=turn.events.filter(x=>x.event.type==='tool_completed'&&x.event.tool_name==='create_visualization'&&x.event.is_error===false);
 require(turn.status==='completed'&&turn.turn.runtime_session_id===r.records[0].frame.sessionId&&completed.length===2,'VIZ_TURN_IDENTITY');
 for(const item of r.records){
  require(await digest(item.frame.data)===item.svg_sha256,'VIZ_SVG_IDENTITY');
  validateTemplateSvg(item.frame.data);
  require(item.frame.data.includes(item.frame.title),'VIZ_LABELS');
 }
 const [x,y]=source.variables.map(v=>v.replaceAll('_',' '));
 require(r.records[1].frame.title==='Phase Portrait: '+y+' vs '+x,'VIZ_PHASE_TITLE');
 const temporal=verifyTimeSeries(r.records[0].frame.data,source),phase=verifyPhasePortrait(r.records[1].frame.data,source);
 return {source,vertices:temporal+phase.vertices,markers:phase.markers};
}
