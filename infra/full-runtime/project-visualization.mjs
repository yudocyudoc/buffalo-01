// Private immutable comparison artifacts; recompute source/geometry from
// project storage, not from a duplicated client series or a declared winner.
import {readProjectBody,projectModel} from './project.mjs';
import {RUN_ID,projectRuns} from './project-runs.mjs';
import {projectConversations} from './project-conversations.mjs';
import {validVisualizationRecord,verifyVisualizationRecord} from './visualization-record.mjs';
import {digest} from './provider-wire.mjs';
const MAX=512*1024,PAGE=50;
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
const init=sql=>sql.exec('CREATE TABLE IF NOT EXISTS visualization_records (seq INTEGER PRIMARY KEY, artifact_id TEXT NOT NULL UNIQUE, conversation_id TEXT NOT NULL, turn_id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(conversation_id,turn_id))');
function sourceRequest(storage){
 return async path=>{
  const req=new Request('https://internal'+path);
  const run=/^\/project\/runs\/([^/]+)$/.exec(path),model=/^\/project\/model\/revisions\/(\d+)$/.exec(path);
  if(run)return projectRuns(req,storage,run[1]);
  if(model)return projectModel(req,storage,Number(model[1]));
  if(path.startsWith('/project/conversations/'))return projectConversations(req,storage);
  return empty(404);
 };
}
export async function projectVisualization(request,storage,id=null){
 const {sql}=storage;
 if(id===null){
  if(request.method!=='GET')return empty(405);
  const after=new URL(request.url).searchParams.get('after')??'0';
  if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
  init(sql);
  const rows=sql.exec('SELECT seq,artifact_id,conversation_id,turn_id FROM visualization_records WHERE seq>? ORDER BY seq LIMIT ?',Number(after),PAGE+1).toArray();
  const items=rows.slice(0,PAGE);return json({items,next_after:rows.length>PAGE?items.at(-1).seq:null});
 }
 if(!RUN_ID.test(id))return empty(404);
 if(!['GET','PUT'].includes(request.method))return empty(405);
 init(sql);
 const find=()=>sql.exec('SELECT body FROM visualization_records WHERE artifact_id=?',id).toArray()[0];
 if(request.method==='GET'){
  const row=find();return row?new Response(row.body,{headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','x-buffalo-record-sha256':await digest(row.body)}}):empty(404);
 }
 const parsed=await readProjectBody(request,MAX);
 if(parsed.error)return empty(parsed.error);
 const {body,value}=parsed;
 if(value?.artifact_id!==id)return empty(409);
 if(!validVisualizationRecord(value))return empty(422);
 try{await verifyVisualizationRecord(sourceRequest(storage),value);}
 catch(e){
  const code=String(e?.message);
  if(/^VIZ_(RUN|TURN)_UNAVAILABLE_404$/.test(code)||code==='VIZ_PARENT_UNAVAILABLE')return empty(404);
  if(/^VIZ_(SOURCE|PARENT|TURN)_IDENTITY$/.test(code))return empty(409);
  if(code.startsWith('VIZ_'))return empty(422);
  throw e;
 }
 return storage.transactionSync(()=>{
  const old=find();if(old)return empty(old.body===body?204:409);
  if(sql.exec('SELECT 1 FROM visualization_records WHERE conversation_id=? AND turn_id=?',value.conversation_id,value.turn_id).toArray().length)return empty(409);
  sql.exec('INSERT INTO visualization_records(artifact_id,conversation_id,turn_id,body) VALUES (?,?,?,?)',id,value.conversation_id,value.turn_id,body);
  return empty(201);
 });
}
