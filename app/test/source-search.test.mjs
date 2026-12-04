import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';

process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));
const {crawl}=await import('../lib/crawler.mjs');
const {StudioStore}=await import('../lib/studio.mjs');

test('source search explores an unseen path and offers only the matching screen',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-target-search-'));
 const assets=path.join(dir,'assets');await fs.mkdir(assets);
 const fixture=http.createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/target')return res.end('<h1>Готово к получению</h1><p>Код получения 8381</p>');
  if(req.url==='/catalog')return res.end('<h1>Каталог</h1><a href="/target">Статус заказа</a>');
  res.end('<h1>Главная</h1><a href="/catalog">Каталог</a>');
 });
 await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${fixture.address().port}`,config={width:393,height:760,maxStates:1,orderStatusWaitMs:0},db={references:[],captures:[],reports:[]};
 try{
  const [design]= (await crawl({url:base+'/target',config,dir:assets})).items;
  const [visited]= (await crawl({url:base+'/',config,dir:assets})).items;
  db.references.push({...design,id:'design',name:'Статус заказа'});db.captures.push(visited);
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init(),project=await store.create('Поиск');
  project.referenceIds.push('design');project.captureIds.push(visited.id);
  const result=await store.searchUrl(project.id,{referenceId:'design',url:base+'/',config});
  assert.ok(result.scanned>=1);
  assert.ok(result.candidates.length>=1);
  assert.ok(result.candidates.every(candidate=>db.captures.find(item=>item.id===candidate.id)?.url.endsWith('/target')));
  assert.deepEqual(project.captureIds,[visited.id],'search does not attach candidates before selection');
  project.captureIds.push(result.candidates[0].id);
  const repeated=await store.searchUrl(project.id,{referenceId:'design',url:base+'/',config});
  assert.ok(repeated.candidates.some(candidate=>candidate.id===result.candidates[0].id),'an existing suitable capture remains available');
 }finally{await new Promise(resolve=>fixture.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
