import {WebSocket} from 'ws';
import {readSession,assertDemand} from './session-client.mjs';
export {assertDemand};
export async function session(options){
 const ws=new WebSocket('ws://127.0.0.1:8793/api/v1'),tools=[];
 try{
  options.scenario?.onSocket?.(ws);
  // Test-only consumer frame injection: never changes the original server,
  // gateway receipt, provider response or production/remote reader.
  const transform=options.scenario?.fixtureFrameTransform;
  if(!transform)return await readSession(ws,{...options,tools});
  const input=new EventTarget();input.send=data=>ws.send(data);input.close=(...args)=>ws.close(...args);
  ws.addEventListener('message',event=>{
   try{for(const frame of transform(JSON.parse(event.data)))input.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(frame)}));}
   catch{input.dispatchEvent(new Event('error'));}
  });
  ws.addEventListener('error',()=>input.dispatchEvent(new Event('error')));
  ws.addEventListener('close',event=>{const close=new Event('close');Object.defineProperty(close,'code',{value:event.code});input.dispatchEvent(close);});
  return await readSession(input,{...options,tools});
 }finally{
  if(options.edit)console.log(JSON.stringify({event:'FULL_EDIT_TOOLS',tools}));ws.terminate();
 }
}
