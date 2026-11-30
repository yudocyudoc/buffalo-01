import test from 'node:test';
import assert from 'node:assert/strict';
import {DESTINATIONS,verifyCleanEnvironment,validateReferenceReport,tlsOnly} from './commercial-host-preflight.mjs';
test('public preflight rejects credential, proxy and TLS override environment',()=>{
 verifyCleanEnvironment({PATH:'/usr/bin',HOME:'/tmp'});
 for(const k of ['AWS_SESSION_TOKEN','CLOUDFLARE_API_TOKEN','GH_TOKEN','NODE_OPTIONS','NODE_TLS_REJECT_UNAUTHORIZED','NODE_EXTRA_CA_CERTS','https_proxy','SSL_CERT_FILE'])assert.throws(()=>verifyCleanEnvironment({[k]:'fixture'}),/PREFLIGHT_ENV_NOT_CLEAN/);
 assert.throws(()=>tlsOnly('example.invalid','127.0.0.1'),/PREFLIGHT_DESTINATION/);
 assert.throws(()=>tlsOnly(DESTINATIONS[0],'::1'),/PREFLIGHT_IPV4/);
});
test('preflight report cannot substitute endpoint, admission or HTTP inference',()=>{
 const r={contract:'BUFFALO_PUBLIC_TLS_PREFLIGHT_V1',authorization:false,http_requests:0,live_provider_calls:0,destinations:DESTINATIONS.map(host=>({host,ip:'192.0.2.1',port:443,authorized:true,application_bytes_sent:0}))};
 assert.equal(validateReferenceReport(r),r);
 for(const change of [{authorization:true},{http_requests:1},{live_provider_calls:1},{destinations:[{...r.destinations[0],host:'example.invalid'},r.destinations[1]]}])assert.throws(()=>validateReferenceReport({...r,...change}));
});
