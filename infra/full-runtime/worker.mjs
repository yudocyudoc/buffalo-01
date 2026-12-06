import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {GEMMA} from '../private-merlin/gemma-response.mjs';
import {completion} from './gateway.mjs';
import {engineCompletion,reservationKey} from './engine-gateway.mjs';
import {ENGINE_ENDPOINT} from './engine-protocol.mjs';
import {projectModel} from './project.mjs';
import {projectStructure} from './project-structure.mjs';
import {projectRuns} from './project-runs.mjs';
import {projectSensitivity} from './project-sensitivity.mjs';
import {projectCalibration} from './project-calibration.mjs';
import {projectOptimization} from './project-optimization.mjs';
import {projectVisualization} from './project-visualization.mjs';
import {projectArtifactCatalog} from './artifact-catalog.mjs';
import {projectNativeCatalog} from './native-run-catalog.mjs';
import {projectExperimentCatalog} from './experiment-catalog.mjs';
import {projectArtifactAudit} from './artifact-audit.mjs';
import {projectCatalogAudit} from './catalog-audit.mjs';
import {projectMultipartAudit} from './multipart-audit.mjs';
import {projectParentAudit} from './parent-audit.mjs';
import {projectNativeLtm} from './native-ltm.mjs';
import {migrateNativeRun} from './native-run-migration.mjs';
import {projectRunArtifact} from './project-run-artifacts.mjs';
import {projectConversations} from './project-conversations.mjs';

const deny=()=>new Response(null,{status:404});
const idPattern=/^[a-z0-9][a-z0-9-]{0,62}$/;
function approved(env,project){
  return env.RUNTIME_ENABLED==='true' && project===env.AI_PROJECT && idPattern.test(project) && env.AI?.run &&
    Number.isSafeInteger(Number(env.AI_MAX_CALLS)) && Number(env.AI_MAX_CALLS)>0 &&
    Date.parse(env.AI_EXPIRES_AT)>Date.now();
}

// Only a trusted service binding to this named entrypoint can choose a project.
// The caller authenticates the user and supplies their authorized project ID.
export class FullApplication extends WorkerEntrypoint {
  fetch(request){
    const project=request.headers.get('x-buffalo-project');
    if(!project || !idPattern.test(project) || this.env.RUNTIME_ENABLED!=='true')return deny();
    return this.env.PROJECTS.getByName(project).fetch(request);
  }
  stop(project){
    if(this.env.RUNTIME_ENABLED!=='true'||project!==this.env.AI_PROJECT||!idPattern.test(project))throw Error('STOP_NOT_AUTHORIZED');
    return this.env.PROJECTS.getByName(project).stop(project);
  }
}
export class ModelProvider extends WorkerEntrypoint {
  fetch(request){
    const {project}=this.ctx.props;
    if(!approved(this.env,project))return deny();
    return this.env.PROJECTS.getByName(project).infer(request,project);
  }
}
export class ProjectRuntime extends DurableObject {
  async infer(request,project){
    if(!approved(this.env,project) || !this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))return deny();
    const storage=this.ctx.storage;
    const engine=request.url===ENGINE_ENDPOINT;
    if(engine&&this.env.ENGINE_INFERENCE_ENABLED!=='true')return deny();
    const dispatch=engine?engineCompletion:completion;
    return dispatch(request,this.env.AI,receipt=>storage.transaction(async tx=>{
      const used=await tx.get('bindingCalls')??0;
      if(!approved(this.env,project) || used>=Number(this.env.AI_MAX_CALLS))return false;
      // The same invocation may arrive twice, but identical experiments are legitimate.
      // Legacy engine-request:<hash> keys are intentionally no longer consulted.
      // A deferred narrative is a second, separately keyed step of the same invocation.
      const replayKey=engine?reservationKey(receipt):null;
      if(engine&&(this.env.ENGINE_INFERENCE_ENABLED!=='true'||await tx.get(replayKey)))return false;
      const attempt=used+1;
      await tx.put({bindingCalls:attempt,['inference:'+attempt]:receipt,...(replayKey?{[replayKey]:attempt}:{})});
      return attempt;
    }),(attempt,receipt)=>storage.put('inference:'+attempt,receipt),
      {...(engine&&this.env.ENGINE_REJECTED_CAPTURE==='private-experiment'?{captureRejected:(attempt,capture)=>storage.put('rejected:'+attempt,capture)}:{}),
       ...(engine&&this.env.ENGINE_DEFERRED_NARRATIVE==='true'?{deferNarrative:true}:{}),engineEnabled:this.env.ENGINE_INFERENCE_ENABLED==='true',sensitivityEnabled:this.env.FULL_SENSITIVITY_TOOLS==='true',structureEnabled:this.env.FULL_STRUCTURE_TOOLS==='true',calibrationEnabled:this.env.FULL_CALIBRATION_TOOLS==='true',optimizationEnabled:this.env.FULL_OPTIMIZATION_TOOLS==='true',visualizationEnabled:this.env.FULL_VISUALIZATION_TOOLS==='true'});
  }
  async stop(project){
    if(this.env.RUNTIME_ENABLED!=='true'||project!==this.env.AI_PROJECT||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))throw Error('STOP_NOT_AUTHORIZED');
    const c=this.ctx.container;
    if(await c.inspect()!==null)await c.destroy();
    if(await c.inspect()!==null)throw Error('CONTAINER_STOP_UNCONFIRMED');
    this.ready=false;return {container_stopped:true};
  }
  async prepare(project){
    const c=this.ctx.container;
    if(!c.running){
      const ai=approved(this.env,project);
      if(ai){const intercept=this.ctx.exports.ModelProvider({props:{project}});
        await c.interceptAllOutboundHttp(intercept);
        await c.interceptOutboundHttps('*',intercept);
      }
      c.start({image:c.images.base,instance:'basic',enableInternet:false,env:{
        AUTHENTICATION_KEY:this.env.APP_AUTH_KEY,PORT:'8080',WEBSOCKET_PORT:'8080',BUFFALO_NATIVE_LTM:'true',
        ...(ai?{BUFFALO_PRIVATE_MERLIN_MODEL:GEMMA}:{ }),
        ...(ai&&this.env.ENGINE_INFERENCE_ENABLED==='true'?{BUFFALO_FULL_ENGINE_PROVIDER:'true'}:{})}});
    }
    await c.setInactivityTimeout(120000);
    const port=c.getTcpPort(8080);
    for(let attempt=0;attempt<60;attempt++){
      try{const health=await port.fetch('http://container/status',{signal:AbortSignal.timeout(1000)});
        await health.body?.cancel();if(health.ok){if((await c.inspect())?.image!==c.images.base)throw Error('FULL_IMAGE_IDENTITY');return port;}}catch{}
      await scheduler.wait(250);
    }
    throw Error('ORIGINAL_APP_STARTUP_TIMEOUT');
  }
  async applicationPort(project){
    // Coalesce concurrent cold starts. A running container stays on the fast path.
    if(this.ready && this.ctx.container.running)return this.ctx.container.getTcpPort(8080);
    this.starting??=this.prepare(project).finally(()=>{this.starting=null;});
    const port=await this.starting;
    this.ready=true;
    return port;
  }
  async simulateNative(project,body){
    if(!this.env.APP_AUTH_KEY)return new Response(null,{status:503});
    try{
      await this.applicationPort(project);
      return await this.ctx.container.getTcpPort(8081).fetch(new Request('http://container/simulate',{method:'POST',body}));
    }catch{return new Response(null,{status:503});}
  }
  async fetch(request){
    const url=new URL(request.url);
    const project=request.headers.get('x-buffalo-project');
    const blobs={enabled:this.env.FULL_ARTIFACT_R2==='true',bucket:this.env.ARTIFACTS,scope:this.ctx.id.toString()};
    if(url.pathname.startsWith('/project/runs')&&(!project||!idPattern.test(project)||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project))))return deny();
    const migration=/^\/project\/runs\/([^/]+)\/storage$/.exec(url.pathname);
    if(migration)return migrateNativeRun(request,this.ctx.storage,migration[1],blobs);
    const native=/^\/project\/runs\/([^/]+)\/ltm$/.exec(url.pathname);
    if(native)return projectNativeLtm(request,this.ctx.storage,native[1],body=>this.simulateNative(request.headers.get('x-buffalo-project'),body),blobs);
    if(url.pathname==='/project/model')return projectModel(request,this.ctx.storage);
    const revision=/^\/project\/model\/revisions\/([1-9]\d{0,15})$/.exec(url.pathname);
    if(revision&&Number.isSafeInteger(Number(revision[1])))return projectModel(request,this.ctx.storage,Number(revision[1]));
    const structure=/^\/project\/model\/revisions\/([1-9]\d{0,15})\/structure$/.exec(url.pathname);
    if(structure&&Number.isSafeInteger(Number(structure[1])))return projectStructure(request,this.ctx.storage,Number(structure[1]));
    if(url.pathname.startsWith('/project/model/revisions'))return deny();
    if(url.pathname==='/project/conversations'||url.pathname.startsWith('/project/conversations/'))return projectConversations(request,this.ctx.storage);
    const calibration=/^\/project\/calibration\/(datasets|payoffs|evaluations)(?:\/([^/]+))?$/.exec(url.pathname);
    if(calibration){
      if(!project||!idPattern.test(project)||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))return deny();
      return projectCalibration(request,this.ctx.storage,calibration[1],calibration[2]??null,blobs);
    }
    if(url.pathname.startsWith('/project/calibration'))return deny();
    if(url.pathname==='/project/artifact-catalog'||url.pathname.startsWith('/project/artifact-catalog/')){
      const project=request.headers.get('x-buffalo-project');
      if(!project||!idPattern.test(project)||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))return deny();
      const index={scope:this.ctx.id.toString(),db:this.env.ARTIFACT_INDEX,enabled:this.env.FULL_ARTIFACT_R2==='true'&&this.env.FULL_ARTIFACT_CATALOG==='true'};
      if(['/project/artifact-catalog/native-runs','/project/artifact-catalog/native-runs/reconcile'].includes(url.pathname))return projectNativeCatalog(request,this.ctx.storage,index);
      if(['/project/artifact-catalog/experiments','/project/artifact-catalog/experiments/reconcile'].includes(url.pathname))return projectExperimentCatalog(request,this.ctx.storage,index);
      if(url.pathname==='/project/artifact-catalog/audit')return projectArtifactAudit(request,this.ctx.storage,{...blobs,enabled:index.enabled});
      if(url.pathname==='/project/artifact-catalog/audit-index')return projectCatalogAudit(request,this.ctx.storage,index);
      if(url.pathname==='/project/artifact-catalog/audit-multipart')return projectMultipartAudit(request,this.ctx.storage,{...blobs,enabled:index.enabled});
      if(url.pathname==='/project/artifact-catalog/audit-parents')return projectParentAudit(request,this.ctx.storage,index);
      if(!['/project/artifact-catalog','/project/artifact-catalog/reconcile'].includes(url.pathname))return deny();
      return projectArtifactCatalog(request,this.ctx.storage,index);
    }
    if(url.pathname==='/project/visualizations'||url.pathname.startsWith('/project/visualizations/')){
      const project=request.headers.get('x-buffalo-project');
      if(!project||!idPattern.test(project)||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))return deny();
      const id=url.pathname==='/project/visualizations'?null:url.pathname.slice('/project/visualizations/'.length);
      return projectVisualization(request,this.ctx.storage,id,{enabled:this.env.FULL_ARTIFACT_R2==='true',bucket:this.env.ARTIFACTS,scope:this.ctx.id.toString()});
    }
    if(url.pathname==='/project/optimization'||url.pathname.startsWith('/project/optimization/')){
      if(!project||!idPattern.test(project)||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))return deny();
      return projectOptimization(request,this.ctx.storage,url.pathname==='/project/optimization'?null:url.pathname.slice('/project/optimization/'.length),blobs);
    }
    if(url.pathname==='/project/sensitivity'||url.pathname.startsWith('/project/sensitivity/')){
      if(!project||!idPattern.test(project)||!this.ctx.id.equals(this.env.PROJECTS.idFromName(project)))return deny();
      return projectSensitivity(request,this.ctx.storage,url.pathname==='/project/sensitivity'?null:url.pathname.slice('/project/sensitivity/'.length),blobs);
    }
    if(url.pathname==='/project/runs')return projectRuns(request,this.ctx.storage,null,blobs);
    const artifact=/^\/project\/runs\/([^/]+)\/(?:feedback|narratives\/([^/]+))$/.exec(url.pathname);
    if(artifact)return projectRunArtifact(request,this.ctx.storage,artifact[1],artifact[2],blobs);
    if(url.pathname.startsWith('/project/runs/'))return projectRuns(request,this.ctx.storage,url.pathname.slice('/project/runs/'.length),blobs);
    // Private experiments only: the bounded text of a rejected engine response.
    const rejected=/^\/project\/inference\/([1-9]\d{0,15})\/rejected$/.exec(url.pathname);
    if(rejected){
      if(this.env.ENGINE_REJECTED_CAPTURE!=='private-experiment')return deny();
      if(request.method!=='GET')return new Response(null,{status:405,headers:{Allow:'GET'}});
      const capture=await this.ctx.storage.get('rejected:'+rejected[1]);
      return capture?Response.json(capture,{headers:{'cache-control':'no-store'}}):deny();
    }
    const attempt=/^\/project\/inference\/([1-9]\d{0,15})$/.exec(url.pathname);
    if(attempt){
      if(request.method!=='GET')return new Response(null,{status:405,headers:{Allow:'GET'}});
      const receipt=await this.ctx.storage.get('inference:'+attempt[1]);
      return receipt?Response.json(receipt,{headers:{'cache-control':'no-store'}}):deny();
    }
    if(!this.env.APP_AUTH_KEY)return new Response(null,{status:503});
    let port;
    try{port=await this.applicationPort(request.headers.get('x-buffalo-project'));}
    catch{this.ready=false;return new Response(null,{status:503});}
    url.protocol='http:';url.host='container';url.port='';
    const origin=new Request(url,request);origin.headers.delete('x-buffalo-project');
    return port.fetch(origin);
  }
}
export default {fetch:deny};
