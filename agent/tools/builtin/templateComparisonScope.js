// Private Full comparison lane only. Preserve the original renderer and other
// callers. A freshly acquired exact session-local dataset selects the allowed template.
import {createHash} from 'node:crypto';
const grants=new WeakMap();
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const keys=(x,n)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const fail=code=>{throw Error(code);};
const finite=Number.isFinite;
export const templateComparisonEnabled=()=>process.env.BUFFALO_TEMPLATE_COMPARISON==='true';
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
export function requireTemplateComparison(session,args){
 const g=grants.get(session);
 if(!g||g.used||g.filePath!==args.filePath)fail('BUFFALO_VIZ_SOURCE_NOT_ACQUIRED');
 const {type,variables,title,description,usePython,useAICustom,options}=args;
 if(!g.types.includes(type)||!Array.isArray(variables)||variables.length!==g.names.length||!variables.every((n,i)=>n===g.names[i])||usePython!==true||useAICustom!==false||
  typeof title!=='string'||!title.trim()||title.length>160||(description!==undefined&&(typeof description!=='string'||description.length>240))||
  !keys(options,['timeUnits','seriesUnits','width','height'])||!keys(options.seriesUnits,g.names)||
  ![options.timeUnits,...g.names.map(n=>options.seriesUnits[n])].every(s=>typeof s==='string'&&s.trim()&&s.length<=64)||
  ![options.width,options.height].every(x=>Number.isInteger(x)&&x>=400&&x<=1000)||
  (type==='phase_portrait'&&(options.width!==800||options.height!==600||title!==`Phase Portrait: ${g.names[1].replaceAll('_',' ')} vs ${g.names[0].replaceAll('_',' ')}`))||
  ['difficulty','dataDescription','visualizationGoal'].some(k=>args[k]!==undefined))fail('BUFFALO_VIZ_TEMPLATE_ONLY');
 return g;
}
export function consumeTemplateComparison(g,data){
 if(sha(data)!==g.hash)fail('BUFFALO_VIZ_SOURCE_CHANGED');
 g.used=true;
}
