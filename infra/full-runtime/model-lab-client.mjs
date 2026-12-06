// B1.1 compatible project client: no new solver or inference path.
// The trusted caller supplies a project-scoped request function.
import {digest} from './provider-wire.mjs';
import {RUN_ID,validRun} from './project-runs.mjs';
import {openNativeLtmRun} from './native-ltm-client.mjs';

const require=(condition,code)=>{if(!condition)throw Error(code);};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const idsOf=message=>{
 const ids=message.runIds;
 require(Array.isArray(ids)&&ids.length>0&&ids.length<=8&&
  ids.every(id=>typeof id==='string'&&RUN_ID.test(id))&&new Set(ids).size===ids.length,'INVALID_RUN_SELECTION');
 return ids;
};
const canonical=name=>name.toLowerCase().replace(/[\s_]+/g,'_');
async function readModel(request,path){
 const response=await request(path);
 require(response.status===200,'LAB_MODEL_UNAVAILABLE_'+response.status);
 const body=await response.text(),etag=response.headers.get('etag'),hash=response.headers.get('x-buffalo-model-sha256');
 require(/^"[1-9]\d*"$/.test(etag??'')&&Number.isSafeInteger(Number(JSON.parse(etag)))&&hash===await digest(body),'LAB_MODEL_IDENTITY');
 return {model:JSON.parse(body),etag,revision:Number(JSON.parse(etag)),model_sha256:hash};
}
export async function openModelLab(request,{initialModel}={}){
 if(initialModel!==undefined){
  const response=await request('/project/model',{method:'PUT',headers:{'if-none-match':'*'},body:JSON.stringify(initialModel)});
  require(response.status===201,'LAB_CREATE_FAILED_'+response.status);
 }
 let current=await readModel(request,'/project/model');
 let busy=false;
 async function exclusive(operation){
  require(!busy,'LAB_OPERATION_IN_PROGRESS');busy=true;
  try{return await operation();}finally{busy=false;}
 }
 const identity=()=>({revision:current.revision,model_sha256:current.model_sha256});
 async function readRun(id){
  require(typeof id==='string'&&RUN_ID.test(id),'INVALID_RUN_ID');
  const response=await request('/project/runs/'+id);
  require(response.status===200,'LAB_RUN_UNAVAILABLE_'+response.status);
  const run=await response.json();
  require(['client','server'].includes(run.simulator?.source)&&validRun(run,run.simulator.source),'LAB_INVALID_RUN');
  const parent=await readModel(request,'/project/model/revisions/'+run.revision);
  require(parent.revision===run.revision&&parent.model_sha256===run.model_sha256,'LAB_RUN_PARENT_MISMATCH');
  return run;
 }
 async function save(model){
  return exclusive(async()=>{
   const body=JSON.stringify(model);
   const response=await request('/project/model',{method:'PUT',headers:{'if-match':current.etag},body});
   require(response.status===204,'LAB_SAVE_FAILED_'+response.status);
   const next=await readModel(request,'/project/model/revisions/'+(current.revision+1));
   require(next.etag===response.headers.get('etag')&&next.model_sha256===await digest(body)&&
    next.model_sha256===response.headers.get('x-buffalo-model-sha256'),'LAB_SAVE_IDENTITY');
   current=next;
   return identity();
  });
 }
 async function clientRequest(message,model){
  return exclusive(async()=>{
   require(equal(model,current.model),'LAB_SESSION_MODEL_MISMATCH');
   switch(message.type){
    case 'run_model':{
     // New invocation, not a retry. Native endpoint persists trajectory and LTM
     // together. A failed/ambiguous write is not automatically rerun.
     const id=crypto.randomUUID(),parent=identity();
     const response=await request('/project/runs/'+id+'/ltm',{method:'PUT',body:JSON.stringify(parent)});
     require(response.status===201,'LAB_NATIVE_SIMULATION_FAILED_'+response.status+'_'+id);
     const run=await readRun(id);
     require(run.revision===parent.revision&&run.model_sha256===parent.model_sha256&&run.simulator.source==='server','LAB_NATIVE_PARENT_MISMATCH');
     return {runId:id,simulated:true};
    }
    case 'get_run_info':{
     const response=await request('/project/runs');
     require(response.status===200,'LAB_RUN_LIST_FAILED');
     const page=await response.json();
     require(Array.isArray(page.runs)&&page.next_after===null,'LAB_RUN_LIST_LIMIT');
     const runs=[];
     for(const row of page.runs){
      const run=await readRun(row.run_id);
      require(row.revision===run.revision&&row.model_sha256===run.model_sha256,'LAB_RUN_INDEX_MISMATCH');
      runs.push({id:row.run_id,name:'Revision '+run.revision+' / '+row.run_id,variables:Object.keys(run.series).filter(k=>k!=='time')});
     }
     return {runs};
    }
    case 'get_variable_data':{
     const ids=idsOf(message),names=message.variableNames;
     require(Array.isArray(names)&&names.length>0&&names.length<=64&&names.every(n=>typeof n==='string'&&n.length>0&&n!=='time')&&new Set(names).size===names.length,'LAB_INVALID_VARIABLE_SELECTION');
     const result=[];
     for(const id of ids){
      const {series}=await readRun(id);
      const n=Math.min(series.time.length,message.detailed?200:50);
      const indices=Array.from({length:n},(_,i)=>n===1?0:Math.round(i*(series.time.length-1)/(n-1)));
      const fields=[['time',indices.map(i=>series.time[i])]];
      for(const name of names){
       const matches=Object.keys(series).filter(k=>k!=='time'&&canonical(k)===canonical(name));
       require(matches.length===1,'LAB_VARIABLE_UNAVAILABLE_'+name);
       fields.push([name,indices.map(i=>series[matches[0]][i])]);
      }
      result.push([id,Object.fromEntries(fields)]);
     }
     return Object.fromEntries(result);
    }
    case 'feedback_request':{
     // Do not merge partitions/loop scores from different revisions or runs.
     const ids=idsOf(message);
     require(ids.length===1,'LAB_COMPARATIVE_FEEDBACK_UNSUPPORTED');
     const run=await readRun(ids[0]);
     require(run.revision===current.revision&&run.model_sha256===current.model_sha256,'LAB_FEEDBACK_MODEL_MISMATCH');
     const selected=await openNativeLtmRun(request,ids[0]);
     require(selected.feedback.content.valid===true,'LAB_FEEDBACK_UNAVAILABLE');
     return selected.clientRequest(message);
    }
    default:throw Error('LAB_UNSUPPORTED_CLIENT_REQUEST');
   }
  });
 }
 return {get model(){return structuredClone(current.model);},identity,save,clientRequest,
  async clientReply(message,model){
   try{return {result:await clientRequest(message,model),isError:false};}
   catch(error){return {result:String(error.message??error).slice(0,600),isError:true};}
  }};
}
