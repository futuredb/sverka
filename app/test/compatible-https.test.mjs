import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {gzipSync} from 'node:zlib';
import {requestBuild} from '../lib/compatible-https.mjs';
test('transport retries a broken GET but never repeats a POST',async()=>{
 let gets=0,posts=0;const server=http.createServer((req,res)=>{if(req.method==='POST'){posts++;return req.socket.destroy();}if(++gets<3)return req.socket.destroy();res.end('ready');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{const url=`http://127.0.0.1:${server.address().port}/`;assert.equal((await requestBuild({url})).body.toString(),'ready');assert.equal(gets,3);await assert.rejects(requestBuild({url,method:'POST',body:Buffer.from('test')}));assert.equal(posts,1);}finally{await new Promise(r=>server.close(r));}
});
test('compatible transport preserves redirects/cookies and decompresses response bodies',async()=>{
 const server=http.createServer((req,res)=>{assert.equal(req.headers['accept-encoding'],'identity');res.writeHead(302,{'Location':'/app','Set-Cookie':['first=1; Path=/; HttpOnly','second=2; Path=/'],'Content-Encoding':'gzip'});res.end(gzipSync('ready'));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{const r=await requestBuild({url:`http://127.0.0.1:${server.address().port}/`});assert.equal(r.status,302);assert.equal(r.body.toString(),'ready');assert.equal(r.headers.location,'/app');assert.equal(r.headers['set-cookie'],'first=1; Path=/; HttpOnly\nsecond=2; Path=/');assert.equal(r.headers['content-encoding'],undefined);}finally{await new Promise(r=>server.close(r));}
});
test('compatible HTTPS rejects an untrusted certificate',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-cert-test-'));
 let server;
 try{execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem'),'-days','1','-subj','/CN=localhost'],{stdio:'ignore'});
 server=https.createServer({key:await fs.readFile(path.join(dir,'key.pem')),cert:await fs.readFile(path.join(dir,'cert.pem'))},(req,res)=>res.end('must not be accepted'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 await assert.rejects(requestBuild({url:`https://127.0.0.1:${server.address().port}/`}),e=>['DEPTH_ZERO_SELF_SIGNED_CERT','ERR_TLS_CERT_ALTNAME_INVALID'].includes(e.code));
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
