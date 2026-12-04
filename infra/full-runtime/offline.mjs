import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {LLMWrapper} from '../../utilities/LLMWrapper.js';
import {verifyQuantitative} from './verify-remote-quantitative.mjs';
import {PASS as SMOKE_MODEL_RETURNED} from './remote-quantitative.mjs';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {ENDPOINT} from '../private-merlin/protocol.mjs';
import {GEMMA} from '../private-merlin/gemma-response.mjs';
import {rest} from './test-rest.mjs';
import {session,assertDemand} from './test-session.mjs';
import {simulationModel,simulationScenario} from './simulation-fixture.mjs';
import {createSimulationClient} from './simulation-client.mjs';
import {ENGINE_ENDPOINT} from './engine-protocol.mjs';
import {quantitativeFixture,testOriginalEngine,testFailedOriginalEngine,agentPrompt} from './test-engine.mjs';
import {qualitativeFixture,exerciseQualitative,reopenQualitative} from './test-qualitative.mjs';
import {storePersistentRuns,recoverPersistentRuns} from './test-persistent-runs.mjs';
import {createConversationJournal,modelIdentity} from './conversation-client.mjs';
import {checkConversationBeforeRestart,checkConversationAfterRestart} from './test-persistent-conversations.mjs';
import {createSeldonFixture,exerciseSeldon} from './test-seldon-comparison.mjs';
import {createBassFixture,exerciseBassReference} from './test-seldon-bass-reference.mjs';
import {exerciseDocumentation} from './test-document-project-model.mjs';
import {seedNarrativeRuns, exerciseRunNarratives} from './test-run-narrative.mjs';

import {seedNativeLtm,reopenNativeLtm} from './test-native-ltm.mjs';
import {exerciseModelLab,reopenModelLab,reopenSensitivityReport} from './test-model-lab.mjs';
import {exerciseSensitivityTools,reopenSensitivityTools} from './test-sensitivity-tools.mjs';
import {exerciseCalibrationPersistence,reopenCalibrationPersistence} from './test-calibration-persistence.mjs';
import {exerciseCalibrationTools,reopenCalibrationTools} from './test-calibration-tools.mjs';
import {exerciseCalibrationOptimization} from './test-calibration-optimization.mjs';
import {exerciseOptimizationPersistence,reopenOptimizationPersistence} from './test-optimization-persistence.mjs';
import {exerciseOptimizationTools,reopenOptimizationTools} from './test-optimization-tools.mjs';
import {exerciseTemplateComparison} from './test-template-comparison.mjs';
import {exerciseVisualizationPersistence,reopenVisualizationPersistence} from './test-visualization-persistence.mjs';
import {exerciseSingleRunVisualizations} from './test-single-run-visualization.mjs';
import {exerciseSingleRunPersistence,reopenSingleRunPersistence} from './test-single-run-persistence.mjs';
import {migrateVisualizationArtifacts,reopenR2Visualizations} from './test-r2-visualization-persistence.mjs';
import {exerciseArtifactCatalog,reopenArtifactCatalog} from './test-artifact-catalog.mjs';
import {exerciseMultipartStorage,reopenMultipartStorage} from './test-multipart-storage.mjs';
import {exerciseMultipartLifecycle,reopenMultipartLifecycle} from './test-multipart-lifecycle.mjs';
import {exerciseNativeRunR2,reopenNativeRunR2} from './test-native-run-r2.mjs';
import {exerciseNativeDirectR2,reopenNativeDirectR2} from './test-native-direct-r2.mjs';
import {exerciseNativeCatalog,reopenNativeCatalog} from './test-native-run-catalog.mjs';
import {exerciseSensitivityR2,reopenSensitivityR2} from './test-sensitivity-r2.mjs';
import {exerciseExperimentCatalog,reopenExperimentCatalog} from './test-experiment-catalog.mjs';
import {exerciseCalibrationCatalog,reopenCalibrationCatalog} from './test-calibration-catalog.mjs';
import {exerciseOptimizationR2,reopenOptimizationR2} from './test-optimization-r2.mjs';
import {exerciseOptimizationCatalog,reopenOptimizationCatalog} from './test-optimization-catalog.mjs';
import {exerciseArtifactAudit,reopenArtifactAudit} from './test-artifact-audit.mjs';
import {exerciseCatalogAudit,reopenCatalogAudit} from './test-catalog-audit.mjs';
import {exerciseMultipartAuditBefore,exerciseMultipartAuditAfter,reopenMultipartAudit} from './test-multipart-audit.mjs';
import {exerciseLegacyChunksAudit,exerciseParentAudit,reopenParentAudit} from './test-parent-audit.mjs';
import {exerciseIntegratedRecovery,recoverIntegratedStorage,reopenIntegratedRecovery} from './test-integrated-storage-recovery.mjs';
import {exerciseLargeSensitivity,reopenLargeSensitivity} from './test-large-sensitivity.mjs';
import {exerciseFeedbackDominance} from './test-feedback-dominance.mjs';
import {exerciseCalibrationR2,reopenCalibrationR2} from './test-calibration-r2.mjs';
import {readFileSync} from 'node:fs';
import {seedLtmMatrix,reopenLtmMatrix,matrixReport} from './test-native-ltm-matrix.mjs';

import {exerciseGuardedWs} from '../../research/buffalo-lab/c1-parity/dispatch-ws.mjs';
import {startIsolatedApp} from '../../research/buffalo-lab/c1-parity/isolated-app-launch.mjs';
import {exerciseHostRehearsal} from '../../research/buffalo-lab/c1-parity/host-runner-fixture.mjs';
import {exerciseSemanticCapture} from '../../research/buffalo-lab/c1-parity/semantic-capture-ws.mjs';
import {exerciseInterventionFamilies} from '../../research/buffalo-lab/c1-parity/intervention-families-run.mjs';
import {exerciseComparisonSession} from '../../research/buffalo-lab/c1-parity/comparison-ws.mjs';
import {exerciseParitySession} from '../../research/buffalo-lab/c1-parity/websocket.mjs';
import {FULL_PILOT_MAX_CALLS} from '../../research/buffalo-lab/c1-parity/full-pilot-plan.mjs';
import {exerciseFullPilotFixture} from '../../research/buffalo-lab/c1-parity/full-pilot-fixture.mjs';
const commercialDir=process.env.BUFFALO_COMMERCIAL_CONFIG??null;
const commercial= commercialDir ? await import('../../research/buffalo-lab/c1-parity/commercial-launch.mjs') : null;
const prepared= commercial ? await commercial.prepareCommercialLaunch(commercialDir) : null;
const parityOnly=process.env.C1_PARITY_REPORT??null;
const fullRehearsal=process.env.BUFFALO_FULL_SAVED_RUNS_REHEARSAL??null;
const fullSavedRuns=!!(prepared||fullRehearsal);
const structuredFacts=process.env.BUFFALO_FULL_FACTS_REHEARSAL==='true';
const comparisonArm=process.env.BUFFALO_FULL_SELDON_COMPARATOR??null;
const analysisLab=process.env.BUFFALO_FULL_ANALYSIS_LAB==='true';
if(analysisLab&&(!fullRehearsal||prepared||!structuredFacts||comparisonArm))throw Error('ANALYSIS_LAB_OFFLINE_ONLY');
if(comparisonArm!==null&&(!structuredFacts||!fullRehearsal||prepared||!['full','direct'].includes(comparisonArm)))throw Error('SELDON_COMPARATOR_OFFLINE_ONLY');
if(structuredFacts&&(!fullRehearsal||prepared))throw Error('FACTS_OFFLINE_EXCLUSIVE');
const parityAccumulate=process.env.C1_PARITY_ACCUMULATE==='true';
const parityStrict=process.env.C1_PARITY_STRICT_CACHE==='true';
const parityCompare=process.env.C1_PARITY_COMPARISON==='true';
const parityPairFeedback=process.env.C1_PARITY_COMPARATIVE_FEEDBACK==='true';
const parityInterventionReference=process.env.C1_PARITY_INTERVENTION_REFERENCE==='true';
const parityFamilies=process.env.C1_PARITY_INTERVENTION_FAMILIES==='true';
const semanticCase=process.env.C1_PARITY_SEMANTIC_CASE??null;
const guardedInput=process.env.C1_PARITY_GUARDED_INPUT??null;
 const guardedVariant=process.env.C1_PARITY_GUARDED_VARIANT??null;
 if(guardedVariant&&(!guardedInput||!['no-demand','resolved','unresolved'].includes(guardedVariant)))throw Error('GUARDED_VARIANT_REQUIRES_FIXTURE');
 const guardedBindingLimit=guardedVariant==='no-demand'?10:12;
 const guardedDynamic=process.env.C1_PARITY_GUARDED_DYNAMIC==='true';
 const guardedFault=process.env.C1_PARITY_GUARDED_FAULT||null;
 const guardedTransport=process.env.C1_PARITY_GUARDED_TRANSPORT==='true';
 const guardedBrokerHead=process.env.C1_PARITY_BROKER_HEAD||null;
 const guardedQuote=process.env.C1_PARITY_QUOTE_BROKER==='true';
 const hostRehearsal=process.env.C1_PARITY_HOST_REHEARSAL==='true';
 const solFault=process.env.C1_PARITY_SOL_FAULT||null;
 const isolatedHost=process.env.BUFFALO_ISOLATED_APP_UID!==undefined;
 if(fullRehearsal&&(prepared||!parityOnly||guardedInput||parityStrict||parityAccumulate||parityCompare||semanticCase||parityFamilies))throw Error('FULL_REHEARSAL_EXCLUSIVE');
 if(isolatedHost&&(!hostRehearsal||!guardedQuote||!parityOnly))throw Error('ISOLATED_APP_REHEARSAL_ONLY');
 if(prepared&&(!isolatedHost||!hostRehearsal||!guardedInput||!guardedQuote||parityStrict||parityCompare||parityPairFeedback||guardedVariant||guardedFault||solFault||guardedBrokerHead!==prepared.c.expectedHead||guardedInput!==prepared.c.input||parityOnly!==prepared.c.out))throw Error('COMMERCIAL_RUNTIME_SCOPE');
 if(hostRehearsal&&(!guardedQuote||guardedFault))throw Error('HOST_REHEARSAL_SCOPE');
 if(guardedQuote&&!guardedBrokerHead)throw Error('QUOTE_REQUIRES_BROKER');
 if(guardedBrokerHead&&!guardedInput)throw Error('BROKER_REQUIRES_GUARD');
 if((guardedDynamic||guardedFault)&&!guardedInput)throw Error('G1_BOUNDARY_REQUIRES_GUARD');
if(guardedInput&&(!parityOnly||(!prepared&&!parityPairFeedback)||semanticCase||parityFamilies||parityInterventionReference))throw Error('GUARDED_WS_REQUIRES_EXCLUSIVE_PAIR');
if(semanticCase&&(!parityPairFeedback||parityFamilies||parityInterventionReference||!process.env.C1_PARITY_ACCEPTED_SOURCE||!['A','B','C','D','E','F'].includes(semanticCase)))throw Error('PARITY_SEMANTIC_CAPTURE_REQUIRES_PAIR');
if(parityFamilies&&(!parityOnly||parityAccumulate||parityStrict||parityCompare||parityPairFeedback||parityInterventionReference||process.env.C1_PARITY_FEEDBACK_DEMAND==='true'||process.env.C1_PARITY_LTM_DEMAND==='true'))throw Error('PARITY_FAMILIES_EXCLUSIVE');
if(parityInterventionReference&&!parityPairFeedback)throw Error('PARITY_REFERENCE_REQUIRES_PAIR_FEEDBACK');
if(parityPairFeedback&&!parityCompare)throw Error('PARITY_PAIR_FEEDBACK_REQUIRES_COMPARE');
if(parityCompare&&(!parityStrict||process.env.C1_PARITY_FEEDBACK_DEMAND==='true'))throw Error('PARITY_COMPARE_REQUIRES_STRICT_ONLY');
const parityDemand=process.env.C1_PARITY_FEEDBACK_DEMAND==='true';
const parityLtmDemand=process.env.C1_PARITY_LTM_DEMAND==='true';
if(parityLtmDemand&&!parityDemand)throw Error('PARITY_LTM_DEMAND_REQUIRES_DEMAND');
if(parityDemand&&!parityStrict)throw Error('PARITY_DEMAND_REQUIRES_STRICT');
if(parityStrict&&(!parityOnly||!parityAccumulate))throw Error('PARITY_STRICT_REQUIRES_ACCUMULATE');
if(parityAccumulate&&!parityOnly)throw Error('PARITY_ACCUMULATE_REQUIRES_REPORT');
if(parityOnly&&(process.env.FULL_LTM_LIVE_SOCKET||process.env.FULL_LTM_MATRIX_REPORT))throw Error('PARITY_EXCLUSIVE_OFFLINE_MODE');

const deps=createRequire(join(process.env.FULL_TEST_TOOLS,'entry.cjs'));
const {Miniflare,convertV4MiniflareOptions}=deps('miniflare');
const {build}=deps('esbuild');
// Substitute local TCP listeners for the container port and AI binding.
const testModule=`import {ProjectRuntime} from './infra/full-runtime/worker.mjs';
import {projectNativeLtm} from './infra/full-runtime/native-ltm.mjs';
import {projectSensitivity} from './infra/full-runtime/project-sensitivity.mjs';
import {nativeAdmission} from './infra/full-runtime/native-ltm-storage.mjs';
import {artifactPrefix,artifactKey,putArtifactText,readArtifactText} from './infra/full-runtime/artifact-blob.mjs';
import {putMultipartArtifact,verifyMultipartArtifact,multipartKey} from './infra/full-runtime/artifact-multipart.mjs';
import {executeMultipartOperation,readMultipartOperation,reconcileMultipartOperation} from './infra/full-runtime/artifact-multipart-lifecycle.mjs';
import {digest} from './infra/full-runtime/provider-wire.mjs';
export {FullApplication,default} from './infra/full-runtime/worker.mjs';
export class LocalProject extends ProjectRuntime {
  constructor(ctx,env){
    super(ctx,{...env,AI:{async run(model,wire){
      const r=await fetch('http://127.0.0.1/fixture',{method:'POST',body:JSON.stringify({model,wire})});
      if(!r.ok)throw Error('fixture failed');
      return r.json();
    }}});
  }
  fetch(r){
    const path=new URL(r.url).pathname;
    if(path.startsWith('/fixture/native-admission/')){
      if(this.env.FULL_ARTIFACT_R2!=='true'||r.headers.get('x-buffalo-project')!=='example')return new Response(null,{status:404});
      return this.nativeAdmissionFixture(r,path.slice('/fixture/native-admission/'.length));
    }
    if(path==='/fixture/artifact-audit-fault'||path==='/fixture/artifact-audit-orphan'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example')return new Response(null,{status:404});
      return this.artifactAuditFixture(r,path);
    }
    if(path==='/fixture/optimization-r2-probe'){
      if(this.env.FULL_ARTIFACT_R2!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='GET')return new Response(null,{status:404});
      const sql=this.ctx.storage.sql;
      return Response.json({refs:sql.exec('SELECT COUNT(*) AS n FROM optimization_blob_refs').toArray()[0].n,inline_bytes:sql.exec('SELECT COALESCE(SUM(length(body)),0) AS n FROM optimization_reports').toArray()[0].n});
    }
    if(path==='/fixture/calibration-r2-probe'){
      if(this.env.FULL_ARTIFACT_R2!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='GET')return new Response(null,{status:404});
      const sql=this.ctx.storage.sql;
      return Response.json({refs:sql.exec('SELECT COUNT(*) AS n FROM calibration_blob_refs').toArray()[0].n,inline_bytes:sql.exec('SELECT COALESCE(SUM(length(body)),0) AS n FROM calibration_records').toArray()[0].n});
    }
    if(path==='/fixture/sensitivity-r2-probe'){
      if(this.env.FULL_ARTIFACT_R2!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='GET')return new Response(null,{status:404});
      const sql=this.ctx.storage.sql;
      return Response.json({refs:sql.exec('SELECT COUNT(*) AS n FROM sensitivity_blob_refs').toArray()[0].n,inline_bytes:sql.exec('SELECT COALESCE(SUM(length(body)),0) AS n FROM sensitivity_reports').toArray()[0].n});
    }
    if(path==='/fixture/native-r2-probe'){
      if(this.env.FULL_ARTIFACT_R2!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='GET')return new Response(null,{status:404});
      const sql=this.ctx.storage.sql;
      return Response.json({manifests:sql.exec('SELECT COUNT(*) AS n FROM native_ltm_blob_manifests').toArray()[0].n,inline_parts:sql.exec('SELECT COUNT(*) AS n FROM native_ltm_parts').toArray()[0].n});
    }
    if(path==='/fixture/multipart-audit-fault'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='POST')return new Response(null,{status:404});
      return this.multipartAuditFault(r);
    }
    if(path==='/fixture/multipart-operation'||path.startsWith('/fixture/multipart-operation/')){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example')return new Response(null,{status:404});
      return this.multipartOperationFixture(r,path);
    }
    if(path==='/fixture/multipart-artifact'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example')return new Response(null,{status:404});
      return this.multipartFixture(r);
    }
    if(path.startsWith('/fixture/sensitivity-legacy-limit/')){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='PUT')return new Response(null,{status:404});
      return projectSensitivity(r,this.ctx.storage,path.slice('/fixture/sensitivity-legacy-limit/'.length),{enabled:false,bucket:this.env.ARTIFACTS,scope:this.ctx.id.toString()});
    }
    if(path==='/fixture/parent-audit-fault'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='POST')return new Response(null,{status:404});
      return this.parentAuditFixture(r);
    }
    if(path==='/fixture/index-audit-fault'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='POST')return new Response(null,{status:404});
      return this.indexAuditFixture(r);
    }
    if(path==='/fixture/experiment-catalog-damage'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='POST')return new Response(null,{status:404});
      return this.experimentCatalogDamage(r);
    }
    if(path==='/fixture/native-catalog-damage'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='POST')return new Response(null,{status:404});
      return this.nativeCatalogDamage(r);
    }
    if(path==='/fixture/catalog-schema'||path==='/fixture/catalog-damage'){
      if(this.env.FULL_ARTIFACT_CATALOG!=='true'||r.headers.get('x-buffalo-project')!=='example'||r.method!=='POST')return new Response(null,{status:404});
      return this.catalogFixture(r,path);
    }
    if(path==='/fixture/artifact-probe'){
      if(this.env.FULL_ARTIFACT_R2!=='true'||r.headers.get('x-buffalo-project')!=='example')return new Response(null,{status:404});
      return this.artifactProbe(r);
    }
    if(path==='/fixture/infer'||path==='/fixture/infer-engine'){
      return this.infer(new Request(path==='/fixture/infer-engine'?'${ENGINE_ENDPOINT}':'${ENDPOINT}',r),r.headers.get('x-buffalo-project'));
    }
    return super.fetch(r);
  }
  async artifactAuditFixture(r,path){
    const scope=this.ctx.id.toString(),bucket=this.env.ARTIFACTS;
    if(path==='/fixture/artifact-audit-orphan'){
      const body=JSON.stringify({fixture:'unreferenced-audit-control-v1'});
      const ref={sha256:await digest(body),bytes:new TextEncoder().encode(body).byteLength};
      if(r.method==='POST')await putArtifactText(bucket,scope,body);
      else if(r.method!=='GET')return new Response(null,{status:405});
      if(await readArtifactText(bucket,scope,ref)!==body)throw Error('AUDIT_ORPHAN_FIXTURE');
      return Response.json(ref);
    }
    if(r.method!=='POST')return new Response(null,{status:405});
    const {mode,sha,body,record_id}=await r.json(),key=artifactKey(scope,sha);
    if(mode==='restore_missing_optimization'){
      const sql=this.ctx.storage.sql;
      const ref=sql.exec("SELECT b.sha256,b.bytes FROM optimization_blob_refs b JOIN optimization_reports p ON p.optimization_id=b.optimization_id WHERE b.optimization_id=? AND p.body=''",record_id).toArray()[0];
      if(!ref||ref.sha256!==sha||typeof body!=='string'||new TextEncoder().encode(body).byteLength!==ref.bytes||await digest(body)!==sha)return new Response(null,{status:409});
      // Fixture-only recovery using the same immutable conditional adapter.
      // Existing corrupt content is not overwritten.
      try{await putArtifactText(bucket,scope,body);}catch{return new Response(null,{status:503});}
    }else if(mode==='delete')await bucket.delete(key);
    else if(mode==='corrupt'||mode==='restore'){
      if(typeof body!=='string'||(await digest(body)===sha)!==(mode==='restore'))return new Response(null,{status:400});
      await bucket.put(key,body);
    }else return new Response(null,{status:400});
    return new Response(null,{status:204});
  }
  async nativeAdmissionFixture(r,id){
    const storage=this.ctx.storage,key='fixture-native-solver:'+id,bucket=this.env.ARTIFACTS;
    if(r.method==='GET')return Response.json({attempt:nativeAdmission(storage.sql,id),solver_calls:await storage.get(key)??0,total_solver_calls:await storage.get('fixture-native-r2-total-solver')??0});
    const mode=new URL(r.url).searchParams.get('fault');
    if(r.method!=='PUT'||!['lost_ack','partial'].includes(mode))return new Response(null,{status:400});
    let puts=0;
    const wrapper={get:k=>bucket.get(k),async put(k,b,o){
      puts++;
      if(mode==='partial'&&puts===2)throw Error('fixture R2 interruption before second write');
      const result=await bucket.put(k,b,o);
      if(mode==='lost_ack'&&puts===3)throw Error('fixture R2 lost final acknowledgment');
      return result;
    }};
    return projectNativeLtm(r,storage,id,async body=>{
      await storage.put(key,(await storage.get(key)??0)+1);
      return this.simulateNative('example',body);
    },{enabled:true,bucket:wrapper,scope:this.ctx.id.toString()});
  }
  async multipartAuditFault(r){
    const {operation_id,mode}=await r.json(),scope=this.ctx.id.toString(),bucket=this.env.ARTIFACTS;
    const operation=readMultipartOperation(this.ctx.storage,scope,operation_id);
    if(!operation||operation.state!=='verified'||operation.ref.bytes!==5*1024*1024+37)return new Response(null,{status:400});
    const key=multipartKey(scope,operation.ref);
    if(mode==='delete')await bucket.delete(key);
    else if(mode==='corrupt'||mode==='restore'){
      const body=new Uint8Array(operation.ref.bytes);for(let i=0;i<body.length;i++)body[i]=i%251;
      if(mode==='corrupt')body[0]^=1;
      await bucket.put(key,body);
      if(mode==='restore')await verifyMultipartArtifact(bucket,scope,operation.ref);
    }else return new Response(null,{status:400});
    return new Response(null,{status:204});
  }
  async multipartOperationFixture(r,path){
    const root='/fixture/multipart-operation',scope=this.ctx.id.toString(),storage=this.ctx.storage,bucket=this.env.ARTIFACTS;
    if(path!==root){
      const id=path.slice(root.length+1),operation=readMultipartOperation(storage,scope,id);
      if(!operation)return new Response(null,{status:404});
      if(r.method==='GET')return Response.json(operation);
      if(r.method==='POST')return Response.json(await reconcileMultipartOperation(storage,bucket,scope,id));
      return new Response(null,{status:405});
    }
    if(r.method!=='POST')return new Response(null,{status:405});
    const {id,mode,expected}=await r.json(),size=5*1024*1024+37;
    if(expected.bytes!==size||!['normal','lost_complete','lost_abort','lost_create'].includes(mode))return new Response(null,{status:400});
    if(readMultipartOperation(storage,scope,id))return new Response(null,{status:409});
    let offset=0;
    const data=new ReadableStream({pull(c){
      if(offset===size){c.close();return;}
      const b=new Uint8Array(Math.min(65536,size-offset));
      for(let i=0;i<b.length;i++)b[i]=(offset+i)%251;
      if(mode==='lost_abort'&&offset===0)b[0]^=1;
      offset+=b.length;c.enqueue(b);
    }});
    const faultBucket={
      get:key=>bucket.get(key),
      async createMultipartUpload(key,options){
        if(mode==='lost_create')throw Error('fixture create acknowledgment unavailable');
        const upload=await bucket.createMultipartUpload(key,options);
        return {uploadId:upload.uploadId,uploadPart:(n,b)=>upload.uploadPart(n,b),
          async complete(parts){const result=await upload.complete(parts);if(mode==='lost_complete')throw Error('fixture lost completion acknowledgment');return result;},
          async abort(){if(mode==='lost_abort')throw Error('fixture interrupted before abort');return upload.abort();}
        };
      }
    };
    let error=null;
    try{await executeMultipartOperation(storage,faultBucket,scope,id,data,expected,{maxBytes:size});}
    catch(e){error=e.message;if(!['MULTIPART_COMPLETION_UNCONFIRMED','MULTIPART_ABORT_UNCONFIRMED','MULTIPART_CREATE_UNCONFIRMED'].includes(error))throw e;}
    return Response.json({operation:readMultipartOperation(storage,scope,id),error});
  }
  async multipartFixture(r){
    const key='fixture-multipart-ref',scope=this.ctx.id.toString(),bucket=this.env.ARTIFACTS;
    if(r.method==='POST'){
      if(await this.ctx.storage.get(key))return new Response(null,{status:409});
      const expected=await r.json(),size=10*1024*1024+37;
      if(expected.bytes!==size)return new Response(null,{status:400});
      let offset=0;
      const data=new ReadableStream({pull(c){
        if(offset===size){c.close();return;}
        const b=new Uint8Array(Math.min(65536,size-offset));
        for(let i=0;i<b.length;i++)b[i]=(offset+i)%251;
        offset+=b.length;c.enqueue(b);
      }});
      const ref=await putMultipartArtifact(bucket,scope,data,expected,{maxBytes:size});
      await this.ctx.storage.put(key,ref);
      return Response.json(ref);
    }
    if(r.method!=='GET')return new Response(null,{status:405});
    const ref=await this.ctx.storage.get(key);if(!ref)return new Response(null,{status:404});
    await verifyMultipartArtifact(bucket,scope,ref);return Response.json(ref);
  }
  async parentAuditFixture(r){
    const {mode,id,action}=await r.json(),storage=this.ctx.storage,sql=storage.sql;
    if(!['native','optimization'].includes(mode)||typeof id!=='string')return new Response(null,{status:400});
    const table=mode==='native'?'native_ltm_blob_manifests':'optimization_blob_refs',column=mode==='native'?'run_id':'optimization_id',key='fixture-parent-audit:'+mode+':'+id;
    if(action==='remove_ref'){
      const old=sql.exec('SELECT * FROM '+table+' WHERE '+column+'=?',id).toArray()[0];
      if(!old||await storage.get(key))return new Response(null,{status:409});
      await storage.put(key,old);
      sql.exec('DELETE FROM '+table+' WHERE '+column+'=?',id);
    }else if(action==='restore_ref'){
      const old=await storage.get(key);if(!old)return new Response(null,{status:404});
      if(mode==='native')sql.exec('INSERT INTO native_ltm_blob_manifests(run_id,refs) VALUES (?,?)',old.run_id,old.refs);
      else sql.exec('INSERT INTO optimization_blob_refs(optimization_id,sha256,bytes) VALUES (?,?,?)',old.optimization_id,old.sha256,old.bytes);
      await storage.delete(key);
    }else if(mode==='native'&&action==='alter_attempt'){
      const old=sql.exec('SELECT refs FROM native_r2_attempts WHERE run_id=?',id).toArray()[0];
      if(!old||await storage.get(key))return new Response(null,{status:409});
      await storage.put(key,old);
      const refs=JSON.parse(old.refs);refs.ltm.sha256='0'.repeat(64);
      sql.exec('UPDATE native_r2_attempts SET refs=? WHERE run_id=?',JSON.stringify(refs),id);
    }else if(mode==='native'&&action==='restore_attempt'){
      const old=await storage.get(key);if(!old)return new Response(null,{status:404});
      sql.exec('UPDATE native_r2_attempts SET refs=? WHERE run_id=?',old.refs,id);
      await storage.delete(key);
    }else return new Response(null,{status:400});
    return new Response(null,{status:204});
  }
  async indexAuditFixture(r){
    const {family,record_id,mode,ghost_id}=await r.json(),sql=this.ctx.storage.sql,scope=this.ctx.id.toString(),db=this.env.ARTIFACT_INDEX;
    if(family!=='optimization'||typeof record_id!=='string')return new Response(null,{status:400});
    const key='fixture-index-audit:'+family+':'+record_id;
    const row=()=>sql.exec('SELECT * FROM experiment_catalog_outbox WHERE family=? AND record_id=?',family,record_id).toArray()[0];
    if(mode==='pending')sql.exec("UPDATE experiment_catalog_outbox SET state='pending' WHERE family=? AND record_id=?",family,record_id);
    else if(mode==='remove_outbox'||mode==='alter_authority'){
      const old=row();if(!old||await this.ctx.storage.get(key))return new Response(null,{status:409});
      await this.ctx.storage.put(key,old);
      if(mode==='remove_outbox')sql.exec('DELETE FROM experiment_catalog_outbox WHERE family=? AND record_id=?',family,record_id);
      else{
        const m=JSON.parse(old.metadata);m.ref.sha256='0'.repeat(64);
        sql.exec('UPDATE experiment_catalog_outbox SET metadata=? WHERE family=? AND record_id=?',JSON.stringify(m),family,record_id);
      }
    }else if(mode==='restore_outbox'){
      const old=await this.ctx.storage.get(key);if(!old)return new Response(null,{status:404});
      this.ctx.storage.transactionSync(()=>{
        sql.exec('DELETE FROM experiment_catalog_outbox WHERE family=? AND record_id=?',family,record_id);
        sql.exec('INSERT INTO experiment_catalog_outbox(seq,family,record_id,metadata,state,last_error) VALUES (?,?,?,?,?,?)',old.seq,old.family,old.record_id,old.metadata,old.state,old.last_error);
      });
      await this.ctx.storage.delete(key);
    }else if(mode==='ghost'){
      if(typeof ghost_id!=='string'||ghost_id===record_id)return new Response(null,{status:400});
      await db.prepare('INSERT INTO experiment_catalog(project_scope,family,record_id,seq,revision,model_sha256,sha256,bytes,metadata) SELECT project_scope,family,?,99999,revision,model_sha256,sha256,bytes,metadata FROM experiment_catalog WHERE project_scope=? AND family=? AND record_id=?').bind(ghost_id,scope,family,record_id).run();
    }else return new Response(null,{status:400});
    return new Response(null,{status:204});
  }
  async experimentCatalogDamage(r){
    const db=this.env.ARTIFACT_INDEX,scope=this.ctx.id.toString(),{family='sensitivity',record_id,mode}=await r.json();
    if(!['sensitivity','calibration_dataset','calibration_payoff','calibration_evaluation','optimization'].includes(family))return new Response(null,{status:400});
    if(mode==='conflict')await db.prepare("UPDATE experiment_catalog SET sha256=? WHERE project_scope=? AND family=? AND record_id=?").bind('0'.repeat(64),scope,family,record_id).run();
    else if(mode==='delete')await db.prepare("DELETE FROM experiment_catalog WHERE project_scope=? AND family=? AND record_id=?").bind(scope,family,record_id).run();
    else return new Response(null,{status:400});
    return new Response(null,{status:204});
  }
  async nativeCatalogDamage(r){
    const db=this.env.ARTIFACT_INDEX,scope=this.ctx.id.toString(),{run_id,mode}=await r.json();
    if(mode==='conflict')await db.prepare('UPDATE native_run_catalog SET ltm_sha256=? WHERE project_scope=? AND run_id=?').bind('0'.repeat(64),scope,run_id).run();
    else if(mode==='delete')await db.prepare('DELETE FROM native_run_catalog WHERE project_scope=? AND run_id=?').bind(scope,run_id).run();
    else return new Response(null,{status:400});
    return new Response(null,{status:204});
  }
  async catalogFixture(r,path){
    const db=this.env.ARTIFACT_INDEX,scope=this.ctx.id.toString();
    if(path==='/fixture/catalog-schema'){
      const schema=await r.text();
      // This fixture only installs trusted, simple DDL migration files.
      // Strip standalone line comments before splitting statements; this is
      // not a general SQL parser. Production migrations use Wrangler.
      const statements=schema.split('\\n').filter(line=>!line.trimStart().startsWith('--')).join('\\n').split(';').map(x=>x.trim()).filter(Boolean);
      try{await db.batch(statements.map(stmt=>db.prepare(stmt)));}
      catch(e){return new Response(String(e?.message??e).slice(0,1200),{status:500});}
    }else{
      const {artifact_id,mode}=await r.json();
      if(mode==='conflict')await db.prepare('UPDATE artifact_catalog SET sha256=? WHERE project_scope=? AND artifact_id=?').bind('0'.repeat(64),scope,artifact_id).run();
      else if(mode==='delete')await db.prepare('DELETE FROM artifact_catalog WHERE project_scope=? AND artifact_id=?').bind(scope,artifact_id).run();
      else return new Response(null,{status:400});
    }
    return new Response(null,{status:204});
  }
  async artifactProbe(r){
    const scope=this.ctx.id.toString(),bucket=this.env.ARTIFACTS;
    const body=JSON.stringify({samples:'z'.repeat(3*1024*1024)});
    const ref={sha256:await digest(body),bytes:new TextEncoder().encode(body).byteLength};
    if(r.method==='POST')await putArtifactText(bucket,scope,body);
    if(await readArtifactText(bucket,scope,ref)!==body)throw Error('R2_PROBE_BYTES');
    const refs=this.ctx.storage.sql.exec("SELECT v.artifact_id,length(v.body) AS inline_bytes,b.sha256,b.bytes FROM visualization_records v JOIN visualization_blob_refs b ON v.artifact_id=b.artifact_id ORDER BY v.seq").toArray();
    const list=await bucket.list({prefix:artifactPrefix(scope)});
    if(list.truncated)throw Error('R2_PROBE_TRUNCATED');
    return Response.json({refs,large_bytes:ref.bytes,objects:list.objects.length});
  }
  async simulateNative(project,body){
    if(this.env.FULL_ARTIFACT_R2==='true'){
      const key='fixture-native-r2-total-solver';
      await this.ctx.storage.put(key,(await this.ctx.storage.get(key)??0)+1);
    }
    return fetch('http://127.0.0.1:8081/simulate',{method:'POST',body});
  }
  async applicationPort(){return {fetch(r){const u=new URL(r.url);u.host='127.0.0.1:8080';return fetch(new Request(u,r));}};}
}`;
const script=(await build({stdin:{contents:testModule,resolveDir:process.cwd()},bundle:true,write:false,
  format:'esm',target:'es2022',external:['cloudflare:workers']})).outputFiles[0].text;
const disk=await mkdtemp(join(tmpdir(),'buffalo-full-test-'));
const fixtureOptions=(limit=27,ttl=600000,sensitivity=false,calibration=false,optimization=false,visualization=false,artifactR2=false,artifactCatalog=false)=>({...convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:8793,workers:[
  {name:'client',modules:true,compatibilityDate:'2026-11-19',serviceBindings:{FULL:{name:'full',entrypoint:'FullApplication'}},
    script:"export default {fetch(r,e){const q=new Request(r);q.headers.set('x-buffalo-project',q.headers.get('x-fixture-project')==='other'?'other':'example');q.headers.delete('x-fixture-project');return e.FULL.fetch(q)}}"},
  {name:'full',modules:true,compatibilityDate:'2026-11-19',script,
    bindings:{RUNTIME_ENABLED:'true',APP_AUTH_KEY:'fixture',AI_PROJECT:'example',AI_MAX_CALLS:String(limit),ENGINE_INFERENCE_ENABLED:'true',
      AI_EXPIRES_AT:new Date(Date.now()+ttl).toISOString(),...(sensitivity?{FULL_SENSITIVITY_TOOLS:'true'}:{}),...(calibration?{FULL_CALIBRATION_TOOLS:'true'}:{}),...(optimization?{FULL_OPTIMIZATION_TOOLS:'true'}:{}),...(visualization?{FULL_VISUALIZATION_TOOLS:'true'}:{}),...(artifactR2?{FULL_ARTIFACT_R2:'true'}:{}),...(artifactCatalog?{FULL_ARTIFACT_CATALOG:'true'}:{}),...(fullSavedRuns?{FULL_SAVED_RUNS:'true',...(analysisLab?{FULL_ANALYSIS_LAB:'true'}:{}),...((structuredFacts||prepared?.ledger?.comparison_arm)?{FULL_FACTS_REHEARSAL:'true',...((comparisonArm||prepared?.ledger?.comparison_arm)?{FULL_SELDON_COMPARATOR:comparisonArm||prepared.ledger.comparison_arm}:{})}:{})}:parityOnly?{C1_PARITY_SELDON_ENABLED:'true',...(parityCompare?{C1_PARITY_COMPARISON:'true'}:{})}:{})},durableObjects:{PROJECTS:{className:'LocalProject',useSQLite:true}},...(artifactR2?{r2Buckets:{ARTIFACTS:'buffalo-offline-artifacts'}}:{}),...(artifactCatalog?{d1Databases:{ARTIFACT_INDEX:'buffalo-offline-artifact-index'}}:{})}
]}),resourcePersistencePath:disk});
const options=fixtureOptions();
let mf,child,exited,calls=0,engineCalls=0,scenarioOffset=0,generationOffset=null,lastEngineRequest=null,failNextEngine=false,invalidNextEngine=null;
const key=randomUUID(),base='http://127.0.0.1:8793';
const model={variables:[{name:'Demand',type:'variable',equation:'3'}],relationships:[]};
const doc=(options={})=>mf.dispatchFetch('http://localhost/project/model',{...options,
  headers:{'x-buffalo-project':'example',...options.headers}});
function start(edit,visualization=false,feedbackVisualization=false){
  const env={
      PATH:process.env.PATH,HOME:process.env.HOME,PORT:'8080',WEBSOCKET_PORT:'8080',AUTHENTICATION_KEY:key,BUFFALO_NATIVE_LTM:'true',
      BUFFALO_SIMLIN_PYTHON:process.env.BUFFALO_SIMLIN_PYTHON,
      ...(visualization?{BUFFALO_TEMPLATE_COMPARISON:'true',...(feedbackVisualization?{BUFFALO_TEMPLATE_FEEDBACK:'true'}:{})}:{}),
      ...(parityStrict?{C1_PARITY_STRICT_CACHE:'true',...(parityCompare?{C1_PARITY_COMPARISON:'true',...(parityPairFeedback?{C1_PARITY_COMPARATIVE_FEEDBACK:'true'}:{})}:{}),...(parityDemand?{C1_PARITY_FEEDBACK_DEMAND:'true'}:{})}:{}),
      ALLOW_UNSANDBOXED_FALLBACK:'false',...(edit?{BUFFALO_PRIVATE_MERLIN_MODEL:GEMMA,BUFFALO_FULL_ENGINE_PROVIDER:'true'}:{})};
  if(isolatedHost)return startIsolatedApp({...env,PATH:process.env.BUFFALO_ISOLATED_APP_PATH},parityOnly).then(r=>{child=r.child;exited=r.exited;});
  child=spawn('/usr/bin/setpriv',['--inh-caps=-all','--ambient-caps=-all','--no-new-privs','--',process.execPath,
    '--import','./infra/full-runtime/bootstrap.mjs','app.js'],{stdio:'inherit',env});
  exited=once(child,'exit');
}
async function stop(){if(child){child.kill();await exited;child=null;}}
const scriptedTools=[
  ['read_model_section',{section:'variables',filter:{variableNames:['Demand']}}],
  ['edit_variables',{operation:'update',data:[{name:'Demand',equation:'5'}]}],
  ['update_model',{}]
];
const simulationSteps=[
 ['edit_variables',{operation:'update',data:[{name:'Demand',equation:'5'}]}],
 ['edit_relationships',{operation:'add',data:[{from:'Demand',to:'Inflow',polarity:'+'}]}],
 ['edit_specs',{data:{stopTime:4}}],
 ['edit_modules',{operation:'add',data:[{name:'Operations',parentModule:null}]}],
 ['edit_modules',{operation:'remove',data:[{name:'Operations'}]}],
 ['run_model',{}],
 ['get_run_info',{}],
 ['get_variable_data',{variableNames:['Inventory'],runIds:['run-1'],detailed:true}],
 ['read_file',null]
];
let qualitative=false,seldon=null,bass=null;
let guardedBindingRequests=0;
let engineFixture=guardedInput||fullRehearsal?()=>{throw Error('UNBOUND_FIXTURE_DISPATCH')}:undefined;
function fixture(model,wire){
  if(guardedInput||fullRehearsal)guardedBindingRequests++;
  if(engineFixture)return engineFixture(model,wire);
  if(bass)return bass.reply(model,wire);
  if(seldon)return seldon.reply(model,wire);
  if(qualitative)return qualitativeFixture(model,wire);
  assert.equal(model,GEMMA);
  if(wire.response_format){engineCalls++;if(failNextEngine){failNextEngine=false;throw Error('controlled provider failure');}
    const result=quantitativeFixture(model,wire,generationOffset===null?undefined:agentPrompt);
    const invalid=invalidNextEngine;invalidNextEngine=null;
    if(invalid==='schema_valid')result.choices[0].message.content='{}';
    if(invalid==='total_tokens_valid')result.usage.total_tokens=-1;
    return result;}
  calls++;
  if(!wire.tools)return {model,usage:{prompt_tokens:12,completion_tokens:2049,neurons:1.25},
    choices:[{finish_reason:'length',message:{role:'assistant',content:'truncated fixture'}}]};
  const local=calls-(generationOffset??scenarioOffset);
  if(local>1)assert(wire.messages.some(m=>m.role==='tool' && m.tool_call_id==='step-'+(calls-1)));
  const message={role:'assistant'};
  const generationSteps=[['generate_quantitative_model',{prompt:agentPrompt,difficulty:'normal',parameters:{allowArrays:false,allowModules:false,allowSubTypes:false}}],
    ['edit_variables',{operation:'update',data:[{name:'Demand',equation:'6'}]}],['run_model',{}],
    ['get_variable_data',{variableNames:['Inventory'],runIds:['run-1'],detailed:true}]];
  const step=(generationOffset!==null?generationSteps:scenarioOffset?simulationSteps:scriptedTools)[local-1];
  if(step){
    const [name,originalArgs]=step;
    let args=originalArgs;
    if(name==='read_file'){
      const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='step-'+(calls-1));
      const parsed=JSON.parse(result.content);assert.match(parsed.filePath,/variable_data_\d+\.json$/);args={filePath:parsed.filePath};
    }
    assert(wire.tools.some(t=>t.function.name===name));
    message.tool_calls=[{type:'function',id:'step-'+calls,function:{name,arguments:JSON.stringify(args)}}];
  }else{
    if(generationOffset!==null){const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='step-'+(calls-1));
      const parsed=JSON.parse(result.content);assert.equal(typeof parsed.filePath,'string');}
    else if(scenarioOffset){const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='step-'+(calls-1));
      const parsed=JSON.parse(result.content);assert.deepEqual(JSON.parse(parsed.content)['run-1'].Inventory,[10,15,20,25,30]);}
    message.content='Offline fixture acknowledges operation.';
  }
  return {model,usage:{prompt_tokens:12,completion_tokens:8},
    choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
}
const infer=(body,engine=false)=>mf.dispatchFetch('http://localhost/fixture/'+(engine?'infer-engine':'infer'),{method:'POST',body});
const proxy=createServer(async(req,res)=>{
  try{
    const body=await new Response(req).text();
    if(req.url==='/fixture'){
      const {model,wire}=JSON.parse(body);
      // Evaluate and serialize the fixture before committing HTTP status 200.
      // A controlled binding failure must reach the catch as a single 422.
      const payload=JSON.stringify(await fixture(model,wire));
      res.writeHead(200,{'content-type':'application/json'}).end(payload);
      return;
    }
    assert(['/v1/chat/completions','/v1/engine/completions'].includes(req.url));
    if(req.url==='/v1/engine/completions')lastEngineRequest=body;
    const r=await infer(body,req.url==='/v1/engine/completions');
    const payload=await r.text();
    res.writeHead(r.status,{'content-type':'application/json'}).end(payload);
  }catch(e){
    console.error(e);
    if(res.headersSent){res.destroy(e);return;}
    res.writeHead(422).end();
  }
});
try{
  if(parityOnly){
    mf=new Miniflare(fixtureOptions(fullSavedRuns?FULL_PILOT_MAX_CALLS:guardedInput?guardedBindingLimit:semanticCase?6:parityFamilies?1:parityPairFeedback?7:parityCompare?6:parityLtmDemand?6:parityDemand?7:parityStrict?9:parityAccumulate?7:6));await mf.ready;
    proxy.listen(80,'127.0.0.1');await once(proxy,'listening');
    await start(true);await rest(base,key);
    const request=(path,init={})=>mf.dispatchFetch('http://localhost'+path,init);
    if(fullSavedRuns){
      const host={request,key,bindProvider:provider=>{engineFixture=provider;},out:parityOnly};
      const r=prepared?await commercial.executeCommercialPilot(commercialDir,prepared,host)
        :await exerciseFullPilotFixture(fullRehearsal,parityOnly,{...host,session,structuredFacts,comparisonArm,analysisLab});
      assert.equal(calls+engineCalls,0,'DEFAULT_FIXTURE_BYPASS');
      assert.equal(guardedBindingRequests,r.sessions.reduce((n,s)=>n+s.gateway_receipts.length,0),'FULL_BINDING_COUNT');
      console.log('BUFFALO_SD_AI_FULL_SAVED_RUNS '+JSON.stringify({origin:r.origin,sessions:r.sessions.length,provider_calls:r.live_provider_calls}));
    }
    else if(guardedInput){engineFixture=()=>{throw Error('UNBOUND_FIXTURE_DISPATCH');};if(hostRehearsal)await exerciseHostRehearsal(request,key,provider=>{engineFixture=provider;},guardedInput,parityOnly,guardedBrokerHead,guardedVariant,solFault);else await exerciseGuardedWs(request,key,provider=>{engineFixture=provider;},guardedInput,parityOnly,{feedbackVariant:guardedVariant??'resolved',variantExperiment:guardedVariant!==null,dynamicPlannerIds:guardedDynamic,fault:guardedFault,transportExperiment:guardedTransport,brokerHead:guardedBrokerHead,quoteBroker:guardedQuote});assert.equal(calls+engineCalls,0,'DEFAULT_FIXTURE_BYPASS');if(solFault){assert.equal(guardedBindingRequests,6,'SOL_NEGATIVE_BINDING_COUNT');}else if(guardedFault){assert(guardedBindingRequests>0&&guardedBindingRequests<=guardedBindingLimit,'BOUNDARY_BINDING_COUNT');}else assert.equal(guardedBindingRequests,guardedBindingLimit,'BINDING_REQUEST_COUNT');console.log('C1_GUARDED_BOUNDARY_PASS '+JSON.stringify({binding_requests:guardedBindingRequests,default_fixture_calls:calls+engineCalls,external_transport:'not_configured_isolated_loopback'}));}
    else if(semanticCase)await exerciseSemanticCapture(request,key,provider=>{engineFixture=provider;},parityOnly,process.env.C1_PARITY_ACCEPTED_SOURCE,semanticCase);
    else if(parityFamilies){engineFixture=()=>{throw Error('FAMILIES_INFERENCE_FORBIDDEN');};await exerciseInterventionFamilies(request,parityOnly);}
    else if(parityCompare)await exerciseComparisonSession(request,key,provider=>{engineFixture=provider;},parityOnly,{pairFeedback:parityPairFeedback,interventionReference:parityInterventionReference});
    else await exerciseParitySession(request,key,provider=>{engineFixture=provider;},parityOnly,{accumulate:parityAccumulate,strictCache:parityStrict,demand:parityDemand,ltmDemand:parityLtmDemand});
  }else{
  mf=new Miniflare(options);await mf.ready;
  const created=await doc({method:'PUT',headers:{'if-none-match':'*'},body:JSON.stringify(model)});
  assert.equal(created.status,201);
  start(false);await rest(base,key);
  for(const [mode,agents] of [['cld',['socrates','athena_CLD','merlin']],['sfd',['themis','athena_SFD','socrates','merlin']]]){
    for(const agent of agents)await session({mode,key,agent,model:mode==='cld'?{variables:[{name:'Trust',type:'variable'}],relationships:[]}:model});
  }
  await stop();assert.equal(calls,0);console.log('FULL_ORIGINAL_REST_AND_FIVE_CONFIGURATIONS');
  proxy.listen(80,'127.0.0.1');await once(proxy,'listening');
  start(true);await rest(base,key);
  const smokeModel=await testOriginalEngine(base,key);assert.equal(engineCalls,2);assert.equal(calls,0);
  const engineReceiptResponse=await mf.dispatchFetch('http://localhost/project/inference/1');
  assert.equal(engineReceiptResponse.status,200);
  const engineReceipt=await engineReceiptResponse.json();
  assert.equal(engineReceipt.channel,'original-engine');assert.equal(engineReceipt.status,'OK');
  assert.equal(engineReceipt.response_format,'json_schema');assert.equal(engineReceipt.neurons,1.5);
  assert.equal(engineReceipt.schema_sha256,createHash('sha256').update(JSON.stringify(LLMWrapper.prototype.generateQuantitativeSDJSONResponseSchema(false,false,false,false).toJSONSchema())).digest('hex'));
  assert.equal(engineReceipt.predicates.schema_valid,true);assert.equal(engineReceipt.predicates.total_tokens_valid,true);
  assert.deepEqual(engineReceipt.usage,{prompt_tokens:500,completion_tokens:100,total_tokens:null});
  // Run the very same verifier that will consume a real smoke receipt.
  // All inputs here are explicitly controlled-provider fixtures.
  const smokeReceipt={fixture_only:true,status:SMOKE_MODEL_RETURNED,container_stopped:true,single_reservation:true,inference:engineReceipt,model:smokeModel};
  const verified=await verifyQuantitative(smokeReceipt);
  assert.deepEqual(verified.Inventory,[10,15,20,25,30]);
  await assert.rejects(verifyQuantitative({...smokeReceipt,inference:{...engineReceipt,schema_sha256:'0'.repeat(64)}}),/EXACT_ORIGINAL_SCHEMA_HASH/);
  const wrongModel=structuredClone(smokeModel);wrongModel.variables.find(v=>v.name==='Demand').equation='6';
  await assert.rejects(verifyQuantitative({...smokeReceipt,model:wrongModel}));
  // Equivalent auxiliary factorization and variable order are not semantic failures.
  const factored=structuredClone(smokeModel);
  factored.variables.find(v=>v.name==='Demand').equation='DailyDemandRate';
  factored.variables.push({name:'DailyDemandRate',type:'variable',equation:'5',units:'items/Day'});
  factored.variables.reverse();
  const factoredOutcome=await verifyQuantitative({...smokeReceipt,model:factored});
  assert.deepEqual(factoredOutcome.Inventory,[10,15,20,25,30]);
  assert.equal(factoredOutcome.variable_count,4);
  const wrongFactored=structuredClone(factored);
  wrongFactored.variables.find(v=>v.name==='DailyDemandRate').equation='6';
  await assert.rejects(verifyQuantitative({...smokeReceipt,model:wrongFactored}));
  const extraStock=structuredClone(factored);
  extraStock.variables.push({name:'OtherStock',type:'stock',equation:'0'});
  await assert.rejects(verifyQuantitative({...smokeReceipt,model:extraStock}),/EXACT_ONE_STOCK/);
  const extraFlow=structuredClone(factored);
  extraFlow.variables.push({name:'OtherFlow',type:'flow',equation:'0'});
  await assert.rejects(verifyQuantitative({...smokeReceipt,model:extraFlow}),/EXACT_ONE_FLOW/);
  console.log('FULL_QUANTITATIVE_EQUIVALENT_AUXILIARY_ACCEPTED_OFFLINE');
  console.log('FULL_QUANTITATIVE_SMOKE_VERIFIER_OFFLINE '+JSON.stringify({time:verified.time,Inventory:verified.Inventory,Demand:verified.Demand,Inflow:verified.Inflow}));
  const repeatReceipt=await (await mf.dispatchFetch('http://localhost/project/inference/2')).json();
  assert.equal(repeatReceipt.status,'OK');assert.equal(repeatReceipt.request_sha256,engineReceipt.request_sha256);
  assert.notEqual(repeatReceipt.invocation_id,engineReceipt.invocation_id);
  assert.equal((await infer(lastEngineRequest,true)).status,403);assert.equal(engineCalls,2);
  console.log('FULL_ENGINE_IDENTICAL_EXPERIMENTS_ALLOWED_REPLAY_DENIED');
  failNextEngine=true;await testFailedOriginalEngine(base,key);
  assert.equal(failNextEngine,false);assert.equal(engineCalls,3);
  const failureReceipt=await (await mf.dispatchFetch('http://localhost/project/inference/3')).json();
  assert.equal(failureReceipt.status,'FAILED');assert.equal(failureReceipt.request_sha256,engineReceipt.request_sha256);
  assert.notEqual(failureReceipt.invocation_id,engineReceipt.invocation_id);
  assert.equal((await infer(lastEngineRequest,true)).status,403);assert.equal(engineCalls,3);
  console.log('FULL_ENGINE_SDK_FAILURE_NO_AUTOMATIC_RETRY');
  // Both regressions travel through the original REST/SDK and workerd.
  // A rejected response still spends exactly one reservation.
  for(const predicate of ['schema_valid','total_tokens_valid']){
    invalidNextEngine=predicate;
    const before=engineCalls;await testFailedOriginalEngine(base,key);
    assert.equal(invalidNextEngine,null);assert.equal(engineCalls,before+1);
    const rejected=await (await mf.dispatchFetch('http://localhost/project/inference/'+engineCalls)).json();
    assert.equal(rejected.status,'REJECTED');assert.deepEqual(rejected.failed_predicates,[predicate]);
    assert.deepEqual(rejected.usage,{prompt_tokens:500,completion_tokens:100,total_tokens:null});
    assert.equal(rejected.neurons,1.5);assert.equal(rejected.request_sha256,engineReceipt.request_sha256);
    assert.equal((await infer(lastEngineRequest,true)).status,403);assert.equal(engineCalls,before+1);
  }
  console.log('FULL_ENGINE_SCHEMA_AND_USAGE_REJECTION_RECEIPTS');
  const old={'if-match':created.headers.get('etag')};
  let etag=old['if-match'];
  const journalRequest=(path,init={})=>mf.dispatchFetch('http://localhost'+path,init);
  const journalOther=(path,init={})=>journalRequest(path,{...init,headers:{...init.headers,'x-fixture-project':'other','x-buffalo-project':'example'}});
  const journalInput=modelIdentity(created);
  const journal=await createConversationJournal(journalRequest,{mode:'sfd',agent:'merlin',provider:'cloudflare'},journalInput);
  let journalOutput;
  await session({mode:'sfd',key,model,agent:'merlin',edit:true,journal,save:async m=>{
    const saved=await doc({method:'PUT',headers:{'if-match':etag},body:JSON.stringify(m)});
    assert.equal(saved.status,204);etag=saved.headers.get('etag');
    journalOutput=modelIdentity(saved);return journalOutput;
  }});
  const conversationState=await checkConversationBeforeRestart(journalRequest,journalOther,journal,journalInput,journalOutput);
  assert.equal((await doc({method:'PUT',headers:old,body:JSON.stringify(model)})).status,412);
  // A second original session runs a real stock/flow simulation in the compatible client.
  scenarioOffset=calls;const scenario=simulationScenario();
  await session({mode:'sfd',key,model:simulationModel(),agent:'merlin',edit:true,scenario,
    save:async m=>{scenario.snapshots.push(structuredClone(m));}});
  assert.equal(calls,14);
  // An empty client model invokes the ORIGINAL sandboxed generation tool, then
  // edits and simulates the generated model and persists each confirmed update.
  generationOffset=calls;
  const sim=createSimulationClient(),snapshots=[];
  await session({mode:'sfd',key,model:{variables:[],relationships:[]},agent:'merlin',edit:true,
    scenario:{message:agentPrompt+' Then edit Demand to 6 and simulate.',capabilities:{supportsArrays:false,supportsModules:false,supportsSubTypes:false},
      clientRequest:(m,model)=>sim.request(m,model),
      verify(model,tools){
        assertDemand(model,'6');assert(snapshots.some(m=>m.variables.some(v=>v.name==='Demand'&&v.equation==='5')));
        for(const name of ['generate_quantitative_model','edit_variables','run_model','get_variable_data'])
          assert(tools.some(t=>t.event==='tool_call_completed'&&t.name===name&&t.isError===false),name);
        const data=sim.runs.get('run-1')?.data;
        assert.deepEqual(data?.time,[0,1,2,3,4]);assert.deepEqual(data?.Inventory,[10,16,22,28,34]);
        console.log('FULL_ORIGINAL_AGENT_GENERATE_EDIT_SIMULATE '+JSON.stringify({time:data.time,Inventory:data.Inventory}));
      }},
    save:async m=>{snapshots.push(structuredClone(m));const saved=await doc({method:'PUT',headers:{'if-match':etag},body:JSON.stringify(m)});
      assert.equal(saved.status,204);etag=saved.headers.get('etag');}});
  assert.equal(engineCalls,6);assert.equal(calls,19);
  const rejectedRequest=JSON.stringify({model:GEMMA,messages:[{role:'user',content:'fixture'}],tools:[]});
  assert.equal((await infer(rejectedRequest)).status,422);
  const lastAttempt=calls+engineCalls;
  await stop();await mf.dispose();mf=new Miniflare(options);await mf.ready;
  const saved=await doc();assert.equal(saved.headers.get('etag'),etag);
  const recovered=await saved.json();assertDemand(recovered,'6');
  const receipt=await mf.dispatchFetch('http://localhost/project/inference/'+lastAttempt);
  assert.equal(receipt.status,200);
  const diagnostic=await receipt.json();
  assert.deepEqual(diagnostic.usage,{prompt_tokens:12,completion_tokens:2049});
  assert.equal(diagnostic.neurons,1.25);
  assert.equal(diagnostic.status,'REJECTED');
  assert(diagnostic.failed_predicates.includes('finish_reason_valid'));
  // There is still one reservation available; replay denial must survive restart
  // independently of the budget. A fresh ID for identical content uses that slot.
  assert.equal((await infer(lastEngineRequest,true)).status,403);assert.equal(engineCalls,6);
  assert.equal((await infer(JSON.stringify({...JSON.parse(lastEngineRequest),invocation_id:randomUUID()}),true)).status,200);
  assert.equal(engineCalls,7);
  const repeatedAfterRestart=await (await mf.dispatchFetch('http://localhost/project/inference/'+(lastAttempt+1))).json();
  assert.equal(repeatedAfterRestart.status,'OK');
  assert.equal((await infer(rejectedRequest)).status,403);
  const historicalMessages=await checkConversationAfterRestart(journalRequest,journalOther,conversationState,journal);
  start(false);await rest(base,key);await session({mode:'sfd',key,agent:'merlin',model:recovered,historicalMessages});
  console.log('FULL_ORIGINAL_SESSION_INITIALIZED_WITH_RECOVERED_HISTORY');
  assert.equal(calls+engineCalls,lastAttempt+1);console.log('FULL_ORIGINAL_EDIT_CONFIRMED_AND_PROJECT_REOPENED_OFFLINE');
  // Separate offline project storage keeps the quantitative replay and
  // lifetime-budget regression above independent of the CLD scenarios.
  await stop();await mf.dispose();
  const cldOptions={...options,resourcePersistencePath:join(disk,'cld')};
  qualitative=true;
  mf=new Miniflare(cldOptions);await mf.ready;
  start(true);await rest(base,key);
  let cldTag;
  const saveCLD=async model=>{
    const headers=cldTag?{'if-match':cldTag}:{'if-none-match':'*'};
    const saved=await doc({method:'PUT',headers,body:JSON.stringify(model)});
    assert.equal(saved.status,cldTag?204:201);
    cldTag=saved.headers.get('etag');
  };
  await exerciseQualitative(base,key,saveCLD,async n=>{
    const r=await mf.dispatchFetch('http://localhost/project/inference/'+n);
    assert.equal(r.status,200);return r.json();
  });
  await stop();await mf.dispose();mf=new Miniflare(cldOptions);await mf.ready;
  const cld=await doc();assert.equal(cld.status,200);assert.equal(cld.headers.get('etag'),cldTag);
  // Consume the Miniflare response before starting the app and awaiting its REST checks.
  // Keep the recovered model, not the response stream, across asynchronous boundaries.
  const recoveredCLD=await cld.json();
  start(false);await rest(base,key);await reopenQualitative(key,recoveredCLD);
  console.log('FULL_ORIGINAL_CLD_REST_MERLIN_AND_PROJECT_REOPENED_OFFLINE');
  // Return to the preexisting quantitative model-only storage; do not
  // start the original app or invoke the controlled provider in this test.
  await stop();await mf.dispose();mf=new Miniflare(options);await mf.ready;
  const request=(path,init={})=>mf.dispatchFetch('http://localhost'+path,init);
  const other=(path,init={})=>request(path,{...init,headers:{...init.headers,'x-fixture-project':'other','x-buffalo-project':'example'}});
  const persistence=await storePersistentRuns(request,other);
  await mf.dispose();mf=new Miniflare(options);await mf.ready;
  await recoverPersistentRuns(request,other,persistence);
  assert.equal(calls+engineCalls,lastAttempt+1);
  // The previous test exhausted its 27 reservations and proved denial.
  // Only the offline controlled-provider fixture receives six new slots;
  // no deployed grant, runtime template or real provider budget changes.
  assert.equal(lastAttempt+1,27);
  await mf.dispose();mf=new Miniflare(fixtureOptions(33));await mf.ready;
  qualitative=false;seldon=createSeldonFixture();
  start(true);await rest(base,key);
  await exerciseSeldon(request,other,key,persistence,seldon,lastAttempt+1);
  assert.equal(calls+engineCalls,lastAttempt+1);
  // A fresh local DO database prevents accidental association of the Bass
  // reference with the unrelated persisted Inventory runs.
  await stop();await mf.dispose();
  mf=new Miniflare({...fixtureOptions(3),resourcePersistencePath:join(disk,'bass')});await mf.ready;
  seldon=null;bass=createBassFixture();
  start(true);await rest(base,key);
  await exerciseBassReference(request,key,bass);
  assert.equal(calls+engineCalls,lastAttempt+1);
  await stop();await mf.dispose();
  const documentationOptions={...fixtureOptions(3),resourcePersistencePath:join(disk,'documentation')};
  mf=new Miniflare(documentationOptions);await mf.ready;
  bass=null;
  start(true);await rest(base,key);
  const documented=await exerciseDocumentation(request,key,provider=>{engineFixture=provider;});
  await stop();await mf.dispose();
  mf=new Miniflare(documentationOptions);await mf.ready;
  const restored=await request('/project/model');
  assert.equal(restored.headers.get('etag'),'"'+documented.revision+'"');
  assert.deepEqual(await restored.json(),documented.model);
  console.log('FULL_DOCUMENTATION_ORIGINAL_REST_THREE_SCHEMAS_REVISION_REOPENED');
  await mf.dispose();
  const narrativeOptions={...fixtureOptions(2),resourcePersistencePath:join(disk,'narratives')};
  mf=new Miniflare(narrativeOptions);await mf.ready;
  const cases=await seedNarrativeRuns(request,other);
  await mf.dispose();mf=new Miniflare(narrativeOptions);await mf.ready;
  start(true);await rest(base,key);
  await exerciseRunNarratives(request,other,key,cases,provider=>{engineFixture=provider;});
  await stop();await mf.dispose();mf=new Miniflare(narrativeOptions);await mf.ready;
  for(const c of cases){
    assert.deepEqual(await (await request(c.narrativePath)).json(),c.saved);
    assert.deepEqual(await (await request(c.path+'/feedback')).json(),c.feedback);
  }
  console.log('FULL_LTM_NARRATIVE_BASS_AND_JOINT_DOMINANCE_REOPENED');
  await mf.dispose();
  const nativeOptions={...fixtureOptions(10),resourcePersistencePath:join(disk,'native-ltm')};
  mf=new Miniflare(nativeOptions);await mf.ready;
  start(false);await rest(base,key);
  const nativeRuns=await seedNativeLtm(request,other);
  await stop();await mf.dispose();
  mf=new Miniflare(nativeOptions);await mf.ready;
  start(true);await rest(base,key);
  await reopenNativeLtm(request,other,key,nativeRuns,provider=>{engineFixture=provider;});
  // New bounded offline B1 laboratory; no existing provider grants or runs reused.
  // Keep the live matrix separate: this branch runs only without a live socket.
  if(!process.env.FULL_LTM_LIVE_SOCKET){
    await stop();await mf.dispose();
    const labOptions={...fixtureOptions(28,600000,true,true,true),resourcePersistencePath:join(disk,'model-lab')};
    mf=new Miniflare(labOptions);await mf.ready;
    start(true);await rest(base,key);
    const labState=await exerciseModelLab(request,other,key,provider=>{engineFixture=provider;});
    await stop();await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    const grid=await reopenModelLab(request,labState,other);
    await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    await reopenSensitivityReport(request,other,grid);
    await start(true);await rest(base,key);
    const dynamic=await exerciseSensitivityTools(request,other,key,provider=>{engineFixture=provider;},grid);
    assert.equal((await request('/project/inference/14')).status,200);
    assert.equal((await request('/project/inference/15')).status,404);
    await stop();await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    const calibration=await reopenSensitivityTools(request,dynamic);
    const calibrated=await exerciseCalibrationPersistence(request,other,calibration);
    await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    await reopenCalibrationPersistence(request,other,calibrated);
    start(true);await rest(base,key);
    const dynamicCalibration=await exerciseCalibrationTools(request,other,key,provider=>{engineFixture=provider;},calibrated);
    assert.equal((await request('/project/inference/21')).status,200);
    assert.equal((await request('/project/inference/22')).status,404);
    await stop();await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    await reopenCalibrationTools(request,dynamicCalibration);
    const optimized=await exerciseCalibrationOptimization(request,calibrated);
    const savedOptimization=await exerciseOptimizationPersistence(request,other,optimized);
    await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    await reopenOptimizationPersistence(request,other,savedOptimization);
    start(true);await rest(base,key);
    const dynamicOptimization=await exerciseOptimizationTools(request,other,key,provider=>{engineFixture=provider;},savedOptimization);
    assert.equal((await request('/project/inference/28')).status,200);
    assert.equal((await request('/project/inference/29')).status,404);
    await stop();await mf.dispose();mf=new Miniflare(labOptions);await mf.ready;
    await reopenOptimizationTools(request,dynamicOptimization);
    await mf.dispose();
    const visualizationOptions={...fixtureOptions(34,600000,false,false,false,true),resourcePersistencePath:join(disk,'model-lab')};
    mf=new Miniflare(visualizationOptions);await mf.ready;
    start(true,true);await rest(base,key);
    const visualized=await exerciseTemplateComparison(request,other,key,provider=>{engineFixture=provider;},labState);
    const storedVisualization=await exerciseVisualizationPersistence(request,other,visualized);
    assert.equal((await request('/project/inference/34')).status,200);
    assert.equal((await request('/project/inference/35')).status,404);
    await stop();await mf.dispose();mf=new Miniflare(visualizationOptions);await mf.ready;
    await reopenVisualizationPersistence(request,other,storedVisualization);
    await mf.dispose();
    const singleRunOptions={...fixtureOptions(42,600000,false,false,false,true),resourcePersistencePath:join(disk,'model-lab')};
    mf=new Miniflare(singleRunOptions);await mf.ready;
    start(true,true);await rest(base,key);
    const singleRunReceipt=await exerciseSingleRunVisualizations(request,other,key,provider=>{engineFixture=provider;},labState);
    const storedSingleRun=await exerciseSingleRunPersistence(request,other,singleRunReceipt);
    assert.equal((await request('/project/inference/42')).status,200);
    assert.equal((await request('/project/inference/43')).status,404);
    await stop();await mf.dispose();mf=new Miniflare(singleRunOptions);await mf.ready;
    await reopenSingleRunPersistence(request,other,storedSingleRun,storedVisualization);
    await mf.dispose();
    const artifactOptions={...fixtureOptions(42,600000,false,false,false,false,true),resourcePersistencePath:join(disk,'model-lab')};
    mf=new Miniflare(artifactOptions);await mf.ready;
    const migratedArtifacts=await migrateVisualizationArtifacts(request,other,[storedVisualization.saved,storedSingleRun.saved]);
    await mf.dispose();mf=new Miniflare(artifactOptions);await mf.ready;
    await reopenR2Visualizations(request,other,migratedArtifacts);
    assert.equal((await request('/project/artifact-catalog')).status,404);
    await mf.dispose();
    const catalogOptions={...fixtureOptions(42,600000,false,false,false,false,true,true),resourcePersistencePath:join(disk,'model-lab')};
    mf=new Miniflare(catalogOptions);await mf.ready;
    const indexed=await exerciseArtifactCatalog(request,other,migratedArtifacts,readFileSync(new URL('./migrations/artifacts/0001_catalog.sql',import.meta.url),'utf8'));
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenArtifactCatalog(request,other,indexed,migratedArtifacts);
    const multipartRef=await exerciseMultipartStorage(request,other);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenMultipartStorage(request,other,multipartRef);
    const uploadOperations=await exerciseMultipartLifecycle(request,other);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    const multipartBefore=await exerciseMultipartAuditBefore(request,other,uploadOperations,multipartRef);
    await reopenMultipartLifecycle(request,other,uploadOperations);
    const multipartAudit=await exerciseMultipartAuditAfter(request,other,uploadOperations,multipartRef,multipartBefore);
    await reopenArtifactCatalog(request,other,indexed,migratedArtifacts);
    const legacyChunks=await exerciseLegacyChunksAudit(request,labState);
    const nativeR2=await exerciseNativeRunR2(request,other,labState,migratedArtifacts);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenNativeRunR2(request,other,nativeR2,migratedArtifacts);
    // Earlier storage/reopen probes intentionally run with the application
    // stopped. A new native simulation needs bootstrap's port 8081 service.
    await start(true);await rest(base,key);
    const directNative=await exerciseNativeDirectR2(request,other,labState);
    // Stop the solver before the recovery rehearsal: no replay can rely on it.
    await stop();await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenNativeDirectR2(request,other,directNative,migratedArtifacts);
    const nativeIndex=await exerciseNativeCatalog(request,other,nativeR2,directNative,readFileSync(new URL('./migrations/artifacts/0002_native_runs.sql',import.meta.url),'utf8'));
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenNativeCatalog(request,other,nativeIndex,directNative);
    const sensitivityR2=await exerciseSensitivityR2(request,other,grid,dynamic);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenSensitivityR2(request,other,sensitivityR2);
    const experimentIndex=await exerciseExperimentCatalog(request,other,sensitivityR2,readFileSync(new URL('./migrations/artifacts/0003_experiments.sql',import.meta.url),'utf8'));
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenExperimentCatalog(request,other,experimentIndex,sensitivityR2);
    const calibrationR2=await exerciseCalibrationR2(request,other,savedOptimization,sensitivityR2.evaluation);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenCalibrationR2(request,other,calibrationR2);
    const calibrationIndex=await exerciseCalibrationCatalog(request,other,calibrationR2,experimentIndex,sensitivityR2.evaluation.record_id,savedOptimization);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenCalibrationCatalog(request,other,calibrationIndex,calibrationR2);
    const optimizationR2=await exerciseOptimizationR2(request,other,savedOptimization,dynamicOptimization.item);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenOptimizationR2(request,other,optimizationR2);
    const optimizationIndex=await exerciseOptimizationCatalog(request,other,optimizationR2,calibrationIndex);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenOptimizationCatalog(request,other,optimizationIndex,optimizationR2,calibrationIndex);
    await reopenCalibrationCatalog(request,other,calibrationIndex,calibrationR2,{additionalOptimization:2});
    const auditState=await exerciseArtifactAudit(request,other,directNative);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenArtifactAudit(request,other,auditState);
    const indexAudit=await exerciseCatalogAudit(request,other);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenCatalogAudit(request,other,indexAudit);
    const parentAudit=await exerciseParentAudit(request,other,directNative,grid,legacyChunks);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenParentAudit(request,other,parentAudit);
    const integratedRecovery=await exerciseIntegratedRecovery(request,other,directNative);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await recoverIntegratedStorage(request,other,integratedRecovery);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenIntegratedRecovery(request,other,integratedRecovery);
    await reopenMultipartAudit(request,other,multipartAudit);
    await reopenOptimizationCatalog(request,other,optimizationIndex,optimizationR2,calibrationIndex);
    await reopenNativeCatalog(request,other,nativeIndex,directNative);
    await reopenArtifactCatalog(request,other,indexed,migratedArtifacts);
    const largeSensitivity=await exerciseLargeSensitivity(request,other,grid);
    await mf.dispose();mf=new Miniflare(catalogOptions);await mf.ready;
    await reopenLargeSensitivity(request,other,largeSensitivity);
    assert.equal((await request('/project/inference/43')).status,404);
    // New controlled chart lane, after all existing fixed-cardinality storage controls.
    await mf.dispose();
    const feedbackVizOptions={...fixtureOptions(48,600000,false,false,false,true,true,true),resourcePersistencePath:join(disk,'model-lab')};
    mf=new Miniflare(feedbackVizOptions);await mf.ready;
    await start(true,true,true);await rest(base,key);
    await exerciseFeedbackDominance(request,other,key,provider=>{engineFixture=provider;},labState);
    assert.equal((await request('/project/inference/48')).status,200);
    assert.equal((await request('/project/inference/49')).status,404);
  }
  // Keep the earlier two-case regression intact. The separate matrix has its own
  // fresh local storage and budget. Live mode affects ONLY this matrix.
  if(process.env.FULL_LTM_MATRIX_REPORT){
    await stop();await mf.dispose();
    const socket=process.env.FULL_LTM_LIVE_SOCKET??null;
    if(socket)assert.equal(process.env.FULL_LTM_LIVE_APPROVAL,'RUN_LTM_MATRIX_MAX_64');
    const matrixOptions={...fixtureOptions(64,socket?1800000:600000),resourcePersistencePath:join(disk,'native-ltm-matrix')};
    // The original local expiry is 10 min; allow up to 30 min only for the
    // explicitly opted-in matrix, still with a 64-call durable ceiling.
    const {report,save}=matrixReport(process.env.FULL_LTM_MATRIX_REPORT,socket);
    save();
    mf=new Miniflare(matrixOptions);await mf.ready;
    start(false);await rest(base,key);
    await seedLtmMatrix(request,other,report,save);
    await stop();await mf.dispose();mf=new Miniflare(matrixOptions);await mf.ready;
    start(true);await rest(base,key);
    await reopenLtmMatrix(request,other,key,report,save,provider=>{engineFixture=provider;},{socket});
  }
  }
}finally{await stop();proxy.close();await mf?.dispose();await rm(disk,{recursive:true,force:true});}
