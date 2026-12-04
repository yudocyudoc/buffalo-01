// Private Full comparison lane only. Preserve the original renderer and other
// callers. A freshly acquired exact session-local dataset selects the allowed template.
import {createHash} from 'node:crypto';
const grants=new WeakMap();
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const keys=(x,n)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const fail=code=>{throw Error(code);};
const finite=Number.isFinite;
export const templateComparisonEnabled=()=>process.env.BUFFALO_TEMPLATE_COMPARISON==='true';
export const templateFeedbackEnabled=()=>templateComparisonEnabled()&&process.env.BUFFALO_TEMPLATE_FEEDBACK==='true';
export function invalidateTemplateComparison(session){if(templateComparisonEnabled())grants.delete(session);}
export function recordTemplateComparison(session,filePath,data,runIds,variableNames,detailed){
 if(!templateComparisonEnabled())return;
 if(detailed!==true||!Array.isArray(runIds)||![1,2].includes(runIds.length)||new Set(runIds).size!==runIds.length||!Array.isArray(variableNames)||variableNames.length!==(runIds.length===2?1:2)||new Set(variableNames).size!==variableNames.length)return;
 const names=[...variableNames],single=runIds.length===1;
 if(!names.every(name=>typeof name==='string'&&name.trim()&&name!=='time')||!keys(data,runIds)||!runIds.every(id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)))return;
 const first=data[runIds[0]]?.time;
 if(!Array.isArray(first)||first.length<2||first.length>(single?401:1000)||!first.every((t,i)=>finite(t)&&(i===0||t>first[i-1])))return;
 if(!runIds.every(id=>keys(data[id],['time',...names])&&Array.isArray(data[id].time)&&data[id].time.length===first.length&&data[id].time.every((t,i)=>t===first[i])&&names.every(name=>Array.isArray(data[id][name])&&data[id][name].length===first.length&&data[id][name].every(finite))))return;
 grants.set(session,{filePath,hash:sha(data),names,types:single?['time_series','phase_portrait']:['comparison'],used:false});
}
// A separate opt-in lane admits only a fresh, exact, complete single-partition
// feedback acquisition. The trusted client binds these bytes to the native run.
export function recordTemplateFeedback(session,filePath,data,requested){
 if(!templateFeedbackEnabled())return;
 const c=data?.feedbackContent,m=c?.buffaloVisualization,ids=data?.runIds;
 if(!Array.isArray(requested)||requested.length!==1||!Array.isArray(ids)||ids.length!==1||ids[0]!==requested[0]||
  typeof ids[0]!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ids[0])||
  c?.provenance?.run_id!==ids[0]||c?.valid!==true||m?.kind!=='native_full_grid_absolute_percent_v1'||
  !/^[a-f0-9]{64}$/.test(m.evidence_sha256??'')||typeof m.timeUnits!=='string'||!m.timeUnits.trim()||m.timeUnits.length>64||
  m.partition===undefined||m.partition===null||!Array.isArray(c.feedbackLoops)||c.feedbackLoops.length<2||c.feedbackLoops.length>10)return;
 const names=c.feedbackLoops.map(l=>l.identifier),key='Percent of Model Behavior Explained By Loop';
 if(new Set(names).size!==names.length||!names.every(n=>typeof n==='string'&&/^[A-Za-z0-9_/-]{1,80}$/.test(n)&&n!=='time'))return;
 const first=c.feedbackLoops[0][key];
 if(!Array.isArray(first)||first.length<2||first.length>401||!first.every((p,i)=>finite(p?.time)&&(i===0||p.time>first[i-1].time)))return;
 if(!c.feedbackLoops.every(l=>l.partition===m.partition&&Array.isArray(l[key])&&l[key].length===first.length&&
  l[key].every((p,i)=>p?.time===first[i].time&&finite(p.value)&&p.value>=0&&p.value<=100+1e-10)))return;
 for(let i=0;i<first.length;i++){const total=c.feedbackLoops.reduce((sum,l)=>sum+l[key][i].value,0);if(total!==0&&Math.abs(total-100)>=1e-7)return;}
 grants.set(session,{filePath,hash:sha(data),names,types:['feedback_dominance'],timeUnits:m.timeUnits,used:false});
}
export function requireTemplateComparison(session,args){
 const g=grants.get(session);
 if(!g||g.used||g.filePath!==args.filePath)fail('BUFFALO_VIZ_SOURCE_NOT_ACQUIRED');
 const {type,variables,title,description,usePython,useAICustom,options}=args;
 if(!g.types.includes(type)||!Array.isArray(variables)||variables.length!==g.names.length||!variables.every((n,i)=>n===g.names[i])||usePython!==true||useAICustom!==false||
  typeof title!=='string'||!title.trim()||title.length>160||(description!==undefined&&(typeof description!=='string'||description.length>240))||
  !keys(options,['timeUnits','seriesUnits','width','height'])||!keys(options.seriesUnits,type==='feedback_dominance'?[]:g.names)||
  ![options.timeUnits,...(type==='feedback_dominance'?[]:g.names.map(n=>options.seriesUnits[n]))].every(s=>typeof s==='string'&&s.trim()&&s.length<=64)||
  (type==='feedback_dominance'&&(!templateFeedbackEnabled()||options.timeUnits!==g.timeUnits||title!=='Relative loop influence (one partition)'||options.width!==800||options.height!==600))||
  ![options.width,options.height].every(x=>Number.isInteger(x)&&x>=400&&x<=1000)||
  (type==='phase_portrait'&&(options.width!==800||options.height!==600||title!==`Phase Portrait: ${g.names[1].replaceAll('_',' ')} vs ${g.names[0].replaceAll('_',' ')}`))||
  ['difficulty','dataDescription','visualizationGoal'].some(k=>args[k]!==undefined))fail('BUFFALO_VIZ_TEMPLATE_ONLY');
 return g;
}
export function consumeTemplateComparison(g,data){
 if(sha(data)!==g.hash)fail('BUFFALO_VIZ_SOURCE_CHANGED');
 g.used=true;
}
