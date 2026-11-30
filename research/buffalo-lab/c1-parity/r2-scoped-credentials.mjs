// Operator-side local R2 delegation, never import in an agent or inference host.
// Implements Cloudflare documented HS256 temporary credentials, no network.
// https://developers.cloudflare.com/r2/examples/authenticate-r2-temp-credentials/
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
const ACCOUNT='e0cb52526a69c0f48f001901a5b9a640',BUCKET='buffalo-research-custody';
const keyPattern=/^sha256\/(?:pilot-claims|rehearsal-claims\/[0-9]+-[0-9]+)\/[a-f0-9]{64}\.json$/;
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
export function mintClaimCredentials({parent,objectKey,ttlSeconds=900,nowSeconds=Math.floor(Date.now()/1000)}){
 assert(typeof objectKey==='string'&&keyPattern.test(objectKey),'CLAIM_SCOPE_KEY');
 assert(Number.isSafeInteger(ttlSeconds)&&ttlSeconds>=60&&ttlSeconds<=3600,'CLAIM_SCOPE_TTL');
 assert(Number.isSafeInteger(nowSeconds)&&nowSeconds>0,'CLAIM_SCOPE_TIME');
 assert(parent&&typeof parent.accessKeyId==='string'&&/^[a-f0-9]{32}$/.test(parent.accessKeyId)&&typeof parent.secretAccessKey==='string'&&/^[a-f0-9]{64}$/.test(parent.secretAccessKey)&&!parent.sessionToken,'CLAIM_PARENT_REQUIRED');
 const claims={bucket:BUCKET,actions:['PutObject','GetObject'],paths:{prefixPaths:[],objectPaths:[objectKey]},sub:ACCOUNT,iss:parent.accessKeyId,aud:ACCOUNT+'.r2.cloudflarestorage.com',iat:nowSeconds,exp:nowSeconds+ttlSeconds};
 const message=encode({alg:'HS256',typ:'JWT'})+'.'+encode(claims);
 const jwt=message+'.'+createHmac('sha256',parent.secretAccessKey).update(message).digest('base64url');
 return {accessKeyId:parent.accessKeyId,secretAccessKey:createHash('sha256').update(jwt).digest('hex'),sessionToken:Buffer.from('jwt/'+jwt).toString('base64')};
}
