// Runtime-neutral record contract. No raw SVG response or DOM insertion.
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
import {acquireComparison} from './template-comparison.mjs';
import {validateTemplateSvg} from './template-svg.mjs';
import {verifyVertices} from './comparison-geometry.mjs';
import {validSingleRunRecord,verifySingleRunRecord} from './single-run-visualization-record.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const keys=(x,n)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=(x,n)=>typeof x==='string'&&x.trim()&&x.length<=n;
export function validVisualizationRecord(r){
 if(r?.kind==='single_run_templates_svg_v1')return validSingleRunRecord(r);
 return keys(r,['kind','artifact_id','conversation_id','turn_id','variable','runs','series_sha256','frame','svg_sha256'])&&r.kind==='template_comparison_svg_v1'&&id(r.artifact_id)&&id(r.conversation_id)&&id(r.turn_id)&&text(r.variable,256)&&Array.isArray(r.runs)&&r.runs.length===2&&new Set(r.runs.map(x=>x?.run_id)).size===2&&r.runs.every(x=>keys(x,['run_id','revision','model_sha256','run_sha256','timeUnits','units','samples'])&&id(x.run_id)&&Number.isSafeInteger(x.revision)&&x.revision>0&&hash(x.model_sha256)&&hash(x.run_sha256)&&text(x.timeUnits,64)&&text(x.units,64)&&Number.isInteger(x.samples)&&x.samples>=2&&x.samples<=1000)&&hash(r.series_sha256)&&hash(r.svg_sha256)&&keys(r.frame,['sessionId','visualizationId','title','timestamp','format','data'])&&typeof r.frame.sessionId==='string'&&/^sess_[a-f0-9]{32}$/.test(r.frame.sessionId)&&typeof r.frame.visualizationId==='string'&&/^viz_\d{1,16}_[a-z0-9]{1,32}$/.test(r.frame.visualizationId)&&text(r.frame.title,160)&&text(r.frame.timestamp,64)&&Number.isFinite(Date.parse(r.frame.timestamp))&&r.frame.format==='svg'&&typeof r.frame.data==='string';
}
export async function verifyVisualizationRecord(request,r){
 if(r?.kind==='single_run_templates_svg_v1')return verifySingleRunRecord(request,r);
 require(validVisualizationRecord(r),'VIZ_RECORD_SHAPE');
 const source=await acquireComparison(request,r.runs.map(x=>x.run_id),r.variable);
 require(same(source.rows,r.runs)&&source.series_sha256===r.series_sha256,'VIZ_SOURCE_IDENTITY');
 const turnResponse=await request('/project/conversations/'+r.conversation_id+'/turns/'+r.turn_id);
 require(turnResponse.status===200,'VIZ_TURN_UNAVAILABLE_'+turnResponse.status);
 const turn=await turnResponse.json();
 require(turn.status==='completed'&&turn.turn.runtime_session_id===r.frame.sessionId&&turn.events.some(x=>x.event.type==='tool_completed'&&x.event.tool_name==='create_visualization'&&x.event.is_error===false),'VIZ_TURN_IDENTITY');
 require(await digest(r.frame.data)===r.svg_sha256,'VIZ_SVG_IDENTITY');
 validateTemplateSvg(r.frame.data);
 const vertices=verifyVertices(r.frame.data,source);
 // Original Matplotlib stores labels as comments as well as glyph paths.
 // These checks are consistency indicators, not a proof of visible text.
 require(r.frame.data.includes('Time ('+source.rows[0].timeUnits+')')&&r.frame.data.includes(r.variable+' ('+source.rows[0].units+')')&&r.frame.data.includes(r.frame.title)&&r.runs.every(x=>r.frame.data.includes(x.run_id)),'VIZ_LABELS');
 return {source,vertices};
}
