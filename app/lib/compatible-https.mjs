import http from 'node:http';
import https from 'node:https';
import {gunzipSync,brotliDecompressSync,inflateSync} from 'node:zlib';
const secureAgent=new https.Agent({keepAlive:true,maxSockets:6,rejectUnauthorized:true,minVersion:'TLSv1.2',ecdhCurve:'X25519:P-256:P-384'});
const plainAgent=new http.Agent({keepAlive:true,maxSockets:6});

// Same-origin transport for test servers/networks incompatible with a hybrid
// ClientHello. Browser rendering is unchanged. TLS certificates are validated;
// only the key exchange offer is limited to established elliptic-curve groups.
export async function requestBuild(input){
 for(let attempt=0;attempt<3;attempt++)try{return await requestOnce(input);}catch(error){
  if(attempt===2||!['GET','HEAD'].includes(input.method||'GET')||!['BUILD_NETWORK_TIMEOUT','ECONNRESET','ETIMEDOUT','EPIPE'].includes(error.code||error.message))throw error;
 }
}
function requestOnce({url,method='GET',headers={},body}){
 const target=new URL(url);if(!['https:','http:'].includes(target.protocol))throw new Error('Unsupported protocol');
 const outgoing={...headers};for(const key of Object.keys(outgoing))if(['host','connection','content-length','transfer-encoding'].includes(key.toLowerCase()))delete outgoing[key];
 outgoing['accept-encoding']='identity';
 if(body)outgoing['content-length']=String(body.length);
 return new Promise((resolve,reject)=>{
  const client=target.protocol==='https:'?https:http;
  const req=client.request(target,{method,headers:outgoing,agent:target.protocol==='https:'?secureAgent:plainAgent,...(target.protocol==='https:'?{rejectUnauthorized:true,minVersion:'TLSv1.2',ecdhCurve:'X25519:P-256:P-384'}:{})},res=>{
   const chunks=[];let size=0;
   res.on('data',chunk=>{size+=chunk.length;if(size>30*1024*1024){req.destroy(new Error('BUILD_RESPONSE_TOO_LARGE'));return;}chunks.push(chunk);});
   res.on('error',reject);res.on('end',()=>{
    const headers={};for(const [key,value] of Object.entries(res.headers)){if(value===undefined||['transfer-encoding','connection','content-length'].includes(key))continue;headers[key]=Array.isArray(value)?value.join(key==='set-cookie'?'\n':', '):value;}
    try{let buffer=Buffer.concat(chunks);const decode={gzip:gunzipSync,br:brotliDecompressSync,deflate:inflateSync}[headers['content-encoding']];if(decode){buffer=decode(buffer,{maxOutputLength:30*1024*1024});delete headers['content-encoding'];}resolve({status:res.statusCode,headers,body:buffer});}catch(error){reject(error);}
   });
  });
  const timer=setTimeout(()=>req.destroy(new Error('BUILD_NETWORK_TIMEOUT')),12000);
  req.on('close',()=>clearTimeout(timer));req.on('error',reject);if(body)req.write(body);req.end();
 });
}
export async function installBuildTransport(context,target,onEvent=()=>{}){
 const origin=new URL(target).origin;
 await context.route('**/*',async route=>{
  const req=route.request();if(new URL(req.url()).origin!==origin)return route.continue();
  const info={method:req.method(),path:new URL(req.url()).pathname,type:req.resourceType()};
  try{
   // allHeaders() may wait for Chromium's raw network headers, which in turn
   // wait for the very TLS connection this transport is replacing.
   const headers={...req.headers()},cookies=await context.cookies(req.url());
   if(cookies.length)headers.cookie=cookies.map(c=>`${c.name}=${c.value}`).join('; ');
   const response=await requestBuild({url:req.url(),method:req.method(),headers,body:req.postDataBuffer()});onEvent({...info,status:response.status});
   // Playwright routes only the first request in an HTTP redirect chain.
   // A same-origin document refresh starts a new intercepted GET navigation.
   // Preserve cookies, browser URL and relative resource resolution.
   if([301,302,303,307,308].includes(response.status)&&response.headers.location&&req.isNavigationRequest()&&(req.method()==='GET'||response.status===303||[301,302].includes(response.status))){
    const next=new URL(response.headers.location,req.url());if(next.origin!==origin)return route.abort('blockedbyclient');
    const escaped=next.href.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
    return route.fulfill({status:200,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store',...(response.headers['set-cookie']?{'set-cookie':response.headers['set-cookie']}:{})},body:`<!doctype html><meta http-equiv="refresh" content="0;url=${escaped}"><body>Загрузка…</body>`});
   }
   await route.fulfill(response);
  }
  catch(error){const code=error.code||error.message;onEvent({...info,error:/^[A-Z0-9_]+$/.test(code||'')?code:'REQUEST_FAILED'});await route.abort('failed').catch(()=>{});}
 });
}
