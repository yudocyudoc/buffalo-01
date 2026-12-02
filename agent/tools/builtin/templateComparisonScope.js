// Private Full comparison lane only. Preserve the original renderer and other
// callers. Only a freshly acquired, exact, session-local two-run dataset is eligible.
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
 if(detailed!==true||!Array.isArray(runIds)||runIds.length!==2||new Set(runIds).size!==2||!Array.isArray(variableNames)||variableNames.length!==1)return;
 const name=variableNames[0];
 if(typeof name!=='string'||name==='time'||!keys(data,runIds)||!runIds.every(id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id)))return;
 const first=data[runIds[0]]?.time;
 if(!Array.isArray(first)||first.length<2||first.length>1000||!first.every((t,i)=>finite(t)&&(i===0||t>first[i-1])))return;
 if(!runIds.every(id=>keys(data[id],['time',name])&&Array.isArray(data[id].time)&&data[id].time.length===first.length&&data[id].time.every((t,i)=>t===first[i])&&Array.isArray(data[id][name])&&data[id][name].length===first.length&&data[id][name].every(finite)))return;
 grants.set(session,{filePath,hash:sha(data),name,used:false});
}
export function requireTemplateComparison(session,args){
 const g=grants.get(session);
 if(!g||g.used||g.filePath!==args.filePath)fail('BUFFALO_VIZ_SOURCE_NOT_ACQUIRED');
 const {type,variables,title,description,usePython,useAICustom,options}=args;
 if(type!=='comparison'||!Array.isArray(variables)||variables.length!==1||variables[0]!==g.name||usePython!==true||useAICustom!==false||
  typeof title!=='string'||!title.trim()||title.length>160||(description!==undefined&&(typeof description!=='string'||description.length>240))||
  !keys(options,['timeUnits','seriesUnits','width','height'])||!keys(options.seriesUnits,[g.name])||
  ![options.timeUnits,options.seriesUnits[g.name]].every(s=>typeof s==='string'&&s.trim()&&s.length<=64)||
  ![options.width,options.height].every(x=>Number.isInteger(x)&&x>=400&&x<=1000)||
  ['difficulty','dataDescription','visualizationGoal'].some(k=>args[k]!==undefined))fail('BUFFALO_VIZ_TEMPLATE_ONLY');
 return g;
}
export function consumeTemplateComparison(g,data){
 if(sha(data)!==g.hash)fail('BUFFALO_VIZ_SOURCE_CHANGED');
 g.used=true;
}
