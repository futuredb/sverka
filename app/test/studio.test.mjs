import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {StudioStore} from '../lib/studio.mjs';

test('studio requires agent review and exports a self-contained audit',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-studio-test-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const refId=randomUUID(),capId=randomUUID(),refFile=refId+'.png',capFile=capId+'.png';
  await sharp({create:{width:393,height:852,channels:3,background:'#eee'}}).png().toFile(path.join(assets,refFile));
  await sharp({create:{width:393,height:876,channels:3,background:'#ddd'}}).png().toFile(path.join(assets,capFile));
  const db={references:[{id:refId,name:'Макет',filename:refFile,width:393,height:852}],captures:[{id:capId,name:'Кадр',filename:capFile,width:393,height:876,timecode:'00:08'}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.equal(store.snapshot().agent.configuredAt,null);
  await store.configureAgent({provider:'codex'});
  assert.equal(store.snapshot().agent.allowTransfer,true);
  await store.configureAgent({provider:'external'});
  const p=await store.create('Проверка');await store.addSources(p.id,{referenceIds:[refId],captureIds:[capId]});
  assert.equal(p.frames.length,1);assert.equal(p.frames[0].status,'unmatched');
  await store.setFrame(p.id,p.frames[0].id,{referenceId:refId});
  await assert.rejects(store.audit(p.id),/Агент ещё не проверил/);
  await store.importAgent(p.id,{frames:[{frameId:p.frames[0].id,findings:[{element:'Кнопка',expected:'143 px',actual:'105 px',difference:'Уже на 38 px'}]}]});
  const audit=await store.audit(p.id),html=await fs.readFile(store.reportPath(audit.id),'utf8');
  assert.match(html,/Уже на 38 px/);assert.match(html,/data:image\/png;base64,/);
  assert.match(html,/Кадры без подтверждённой пары/);
  assert.equal(p.frames[0].status,'confirmed');
  assert.doesNotMatch(html,/Локальная проверка|пиксельное сходство/);
  assert.equal(db.reports.length,0);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.equal(reloaded.get(p.id).audits[0].id,audit.id);
  assert.equal(reloaded.agentConfig.provider,'external');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('video upload extracts timeline frames and attaches them to its project',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-video-test-'));
 try{
  await fs.mkdir(path.join(dir,'assets'));
  const video=path.join(dir,'sample.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc=size=320x640:rate=2:duration=3','-pix_fmt','yuv420p','-y',video],{timeout:15000});
  const db={references:[],captures:[],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Видео');
  const result=await store.uploadVideo(p.id,Readable.from(await fs.readFile(video)),{filename:'sample.mp4',width:393});
  assert.ok(result.count>=1);
  assert.equal(result.count,p.frames.length);
  assert.equal(db.captures[0].width,393);
  assert.match(p.frames[0].timecode,/^\d\d:\d\d$/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('Codex receives the prompt before image options and reports failures safely',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-codex-test-'));
 const previous=process.env.SVERKA_CODEX_BIN;
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const refId=randomUUID(),capId=randomUUID(),refFile=refId+'.png',capFile=capId+'.png';
  await sharp({create:{width:40,height:60,channels:3,background:'#eee'}}).png().toFile(path.join(assets,refFile));
  await sharp({create:{width:40,height:60,channels:3,background:'#ddd'}}).png().toFile(path.join(assets,capFile));
  const db={references:[{id:refId,name:'Макет',filename:refFile,width:40,height:60}],captures:[{id:capId,name:'Кадр',filename:capFile,width:40,height:60}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  await store.configureAgent({provider:'codex'});
  const project=await store.create('Проверка Codex');await store.addSources(project.id,{referenceIds:[refId],captureIds:[capId]});
  await store.setFrame(project.id,project.frames[0].id,{referenceId:refId});
  const command=path.join(dir,'fake-codex');
  await fs.writeFile(command,`#!/usr/bin/env node\nconst fs=require('fs');const a=process.argv.slice(2);if(a[0]!=='exec'||!a[1].startsWith('Сравни два прикреплённых изображения'))process.exit(11);if(a.filter(x=>x==='--image').length!==2)process.exit(12);process.stdin.resume();process.stdin.on('end',()=>fs.writeFileSync(a[a.indexOf('--output-last-message')+1],JSON.stringify({findings:[{element:'Кнопка',expected:'40 px',actual:'30 px',difference:'Уже на 10 px',severity:'medium'}]})));\n`,{mode:0o755});
  process.env.SVERKA_CODEX_BIN=command;
  assert.equal((await store.runCodex(project.id)).count,1);
  assert.equal(project.frames[0].findings[0].difference,'Уже на 10 px');
  await fs.writeFile(command,'#!/usr/bin/env node\nprocess.stderr.write("private path and prompt");process.exit(2);\n',{mode:0o755});
  await assert.rejects(store.runCodex(project.id),error=>{
   assert.match(error.safeMessage,/Codex не смог проверить пару 1/);
   assert.doesNotMatch(error.safeMessage,/private path|Command failed|--image/);
   return true;
  });
 }finally{
  if(previous===undefined)delete process.env.SVERKA_CODEX_BIN;else process.env.SVERKA_CODEX_BIN=previous;
  await fs.rm(dir,{recursive:true,force:true});
 }
});
