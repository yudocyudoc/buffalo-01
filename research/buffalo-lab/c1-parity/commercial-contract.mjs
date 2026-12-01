// Published quote, not a verified invoice or an enabled provider connection.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {POLICY,checkWire} from './semantic-live-plan.mjs';
export const QUOTE=Object.freeze({contract:'CF_GEMMA4_PUBLISHED_NEURON_QUOTE_V1',observed_date:'2026-11-29',model:POLICY.model,context_tokens:256000,input_neurons_per_million:9091,output_neurons_per_million:27273,nano_usd_per_neuron:11000,input_usd_per_million:'0.100',output_usd_per_million:'0.300',source_model:'https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/',source_pricing:'https://developers.cloudflare.com/workers-ai/platform/pricing/',basis:'round each token class up to whole neurons; conservative published-rate estimate, not invoice'});
const count=n=>Number.isSafeInteger(n)&&n>=0;
const ceil=(n,d)=>(n+d-1n)/d;
export function quotedCharge(input,output){
 assert(count(input)&&input<=QUOTE.context_tokens&&count(output)&&output<=8192,'QUOTE_TOKEN_BOUND');
 const i=ceil(BigInt(input)*BigInt(QUOTE.input_neurons_per_million),1000000n),o=ceil(BigInt(output)*BigInt(QUOTE.output_neurons_per_million),1000000n);
 return Number((i+o)*BigInt(QUOTE.nano_usd_per_neuron));
}
export function quotedReserve(wire){return quotedCharge(QUOTE.context_tokens,wire.max_completion_tokens);}
export function quotedUsage(usage,wire,transport='REST'){
 assert(usage&&typeof usage==='object'&&!Array.isArray(usage),'QUOTE_USAGE_FIELDS');
 const base=['completion_tokens','prompt_tokens','total_tokens'];
 const native=transport==='NATIVE_BINDING';
 assert(Object.keys(usage).every(k=>base.includes(k)||(native&&['prompt_tokens_details','neurons'].includes(k)))&&base.every(k=>Object.hasOwn(usage,k)),'QUOTE_USAGE_FIELDS');
 if(Object.hasOwn(usage,'prompt_tokens_details')){
  const details=usage.prompt_tokens_details;
  assert(details&&Object.keys(details).join(',')==='cached_tokens'&&count(details.cached_tokens)&&details.cached_tokens<=usage.prompt_tokens,'QUOTE_CACHE_USAGE');
 }
 if(Object.hasOwn(usage,'neurons'))assert(Number.isFinite(usage.neurons)&&usage.neurons>=0,'QUOTE_NEURON_USAGE');
 assert(count(usage.prompt_tokens)&&usage.prompt_tokens>0&&usage.prompt_tokens<=QUOTE.context_tokens,'QUOTE_INPUT_BOUND');
 assert(count(usage.completion_tokens)&&usage.completion_tokens>0&&usage.completion_tokens<=wire.max_completion_tokens,'QUOTE_OUTPUT_BOUND');
 assert(count(usage.total_tokens)&&usage.total_tokens===usage.prompt_tokens+usage.completion_tokens,'QUOTE_TOTAL_MISMATCH');
 // Cache discounts are deliberately not applied. Keep the observed neuron
 // count as independent provider evidence, and never settle below either basis.
 const quote=quotedCharge(usage.prompt_tokens,usage.completion_tokens);
 const observed=Object.hasOwn(usage,'neurons')?Math.ceil(usage.neurons)*QUOTE.nano_usd_per_neuron:0;
 assert(Number.isSafeInteger(observed)&&observed<=quotedReserve(wire),'QUOTE_NEURON_OVER_RESERVE');
 return Math.max(quote,observed);
}
export function endpoint(account,transport='REST'){assert(typeof account==='string'&&/^[a-f0-9]{32}$/.test(account),'ACCOUNT_IDENTITY');assert(['REST','NATIVE_BINDING'].includes(transport),'TRANSPORT_KIND');return transport==='NATIVE_BINDING'?'native-binding://'+account+'/AI/run/'+POLICY.model:'https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/v1/chat/completions';}
const hash=x=>createHash('sha256').update(x).digest('hex');
// The adapter has no default fetch, no credentials and no retry. Only the
// trusted rehearsal harness provides a local responder. G2 wiring is absent.
export function rehearsalTransport(account,respond,transport='REST'){
 const url=endpoint(account,transport);assert(typeof respond==='function');
 return async (packet,{signal}={})=>{
  assert.equal(packet.model,POLICY.model,'TRANSPORT_MODEL');
  assert.equal(hash(packet.request),packet.request_sha256,'TRANSPORT_WIRE_HASH');
  const wire=JSON.parse(packet.request);checkWire(wire,!!wire.response_format);
  assert(!Object.hasOwn(wire,'model'),'TRANSPORT_MODEL_OVERRIDE');
  assert(!Object.hasOwn(wire,'max_tokens')&&!Object.hasOwn(wire,'n')&&!Object.hasOwn(wire,'web_search_options'),'TRANSPORT_UNSUPPORTED_OVERRIDE');
  const body=JSON.stringify({...wire,model:POLICY.model});
  // Preserve both the original wire digest and the REST envelope digest.
  const r=await respond({url,method:'POST',body,body_sha256:hash(body),request_sha256:packet.request_sha256,attempt_id:packet.attempt_id,redirect:'error',retry:0},{signal});
  assert(r&&r.status===200,'TRANSPORT_HTTP_FAILURE');
  assert(typeof r.body==='string'&&Buffer.byteLength(r.body)<=1024*1024,'TRANSPORT_RESPONSE_BOUND');
  // Return bounded HTTP-200 bytes to the durable guard before validating
  // usage, so rejected accounting evidence is not discarded.
  return r.body;
 };
}
