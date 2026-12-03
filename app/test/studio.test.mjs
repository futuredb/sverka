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
import {buildStudioReport} from '../lib/studio-report.mjs';
import {compareStudioPair} from '../lib/studio-visual.mjs';
import {reviewControlText} from '../lib/studio-micro.mjs';
import {concreteReviewDescription,upgradeReviewDescriptions} from '../lib/studio-review.mjs';

test('deleting a project persists without removing other projects or shared source files',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-delete-test-'));
 try{
  await fs.mkdir(path.join(dir,'assets'));
  const db={references:[],captures:[],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const keep=await store.create('Оставить'),remove=await store.create('Удалить');
  const shared=path.join(dir,'assets','shared.png');await fs.writeFile(shared,'source');
  assert.deepEqual(await store.deleteProject(remove.id),{id:remove.id,name:'Удалить'});
  assert.throws(()=>store.get(remove.id),/Проект не найден/);
  await assert.rejects(store.deleteProject(remove.id),/Проект не найден/);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.deepEqual(reloaded.projects.map(p=>p.id),[keep.id]);
  assert.equal(await fs.readFile(shared,'utf8'),'source');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('review suggestions describe a visible difference and the correction',()=>{
 const layout={source:'agent',category:'layout',description:'Вертикальное положение верхней панели',actual:'Подняты примерно на 24 px; строка пересекает статусную строку.',referenceRect:{x:29,y:60,width:342,height:25},captureRect:{x:29,y:37,width:342,height:25}};
 assert.match(concreteReviewDescription(layout),/подняты примерно на 24 px.*Сместить вниз на 24 px/s);
 const data={source:'data',category:'data',description:'Другой текст; расположение и размер оцениваются отдельно.',expected:'«СОХРАНИТЬ»',actual:'«ДАЛЕЕ»'};
 assert.equal(concreteReviewDescription(data),'В макете — «СОХРАНИТЬ»; в реализации — «ДАЛЕЕ».');
 const micro={source:'micro',category:'layout',description:'В реализации надпись выше на 2 px относительно границ кнопки.'};
 assert.match(concreteReviewDescription(micro),/Опустить надпись на 2 px/);
 const project={reviewItems:[{...layout,status:'confirmed'},{...data,status:'pending'},{...micro,status:'pending'}]};
 assert.equal(upgradeReviewDescriptions(project),true);assert.equal(project.reviewItems[0].status,'confirmed');assert.equal(upgradeReviewDescriptions(project),false);
});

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
  assert.equal(p.frames.length,1);assert.equal(p.frames[0].status,'confirmed');assert.equal(p.frames[0].referenceId,refId);
  await store.setFrame(p.id,p.frames[0].id,{referenceId:refId});
  await assert.rejects(store.audit(p.id),/Агент ещё не проверил/);
  await store.importAgent(p.id,{frames:[{frameId:p.frames[0].id,findings:[{element:'Кнопка',expected:'143 px',actual:'105 px',difference:'Уже на 38 px'}]}]});
  const audit=await store.audit(p.id),html=await fs.readFile(store.reportPath(audit.id),'utf8');
  assert.match(html,/Уже на 38 px/);assert.match(html,/data:image\/png;base64,/);
  assert.match(html,/Кадры без подтверждённой пары/);
  assert.equal(p.frames[0].status,'confirmed');assert.equal(p.frames[0].reviewConclusion,'issues');
  await store.importAgent(p.id,{frames:[{frameId:p.frames[0].id,findings:[]}]});
  const uncertain=await store.audit(p.id),uncertainHtml=await fs.readFile(store.reportPath(uncertain.id),'utf8');
  assert.match(uncertainHtml,/Нужна ручная оценка/);
  assert.doesNotMatch(html,/Локальная проверка|пиксельное сходство/);
  assert.equal(db.reports.length,0);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.equal(reloaded.get(p.id).audits[0].id,uncertain.id);
  assert.equal(reloaded.agentConfig.provider,'external');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('new captures receive the visually matching reference automatically',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-auto-pair-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const items=[['red','#d52f45'],['blue','#2156d8'],['capture','#2057d7']];
  for(const [name,color] of items)await sharp({create:{width:320,height:640,channels:3,background:color}}).png().toFile(path.join(assets,name+'.png'));
  const db={references:items.slice(0,2).map(([name])=>({id:name,name,filename:name+'.png',width:320,height:640})),captures:[{id:'capture',name:'Снимок',filename:'capture.png',width:320,height:640}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const project=await store.create('Автоматическое сопоставление');
  await store.addSources(project.id,{referenceIds:['red','blue'],captureIds:['capture']});
  assert.equal(project.frames[0].status,'confirmed');
  assert.equal(project.frames[0].referenceId,'blue');
  assert.equal(project.frames[0].matchedAutomatically,true);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('each design gets at most one implementation and manual reassignment frees the old frame',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-design-pairs-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const colors={red:'#d52f45',blue:'#2156d8',purple:'#8a31bb'};
  for(const [name,color] of Object.entries(colors))await sharp({create:{width:320,height:640,channels:3,background:color}}).png().toFile(path.join(assets,name+'.png'));
  const db={references:Object.keys(colors).map(name=>({id:name,name,filename:name+'.png',width:320,height:640})),captures:['red','blue'].map(name=>({id:'capture-'+name,name:'Снимок '+name,filename:name+'.png',width:320,height:640})),reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init(),project=await store.create('Макеты первыми');
  await store.addSources(project.id,{referenceIds:['red','blue','purple'],captureIds:['capture-red','capture-blue']});
  assert.equal(new Set(project.frames.filter(f=>f.status==='confirmed').map(f=>f.referenceId)).size,2);
  assert.equal(project.frames.some(f=>f.referenceId==='purple'),false);
  const old=project.frames.find(f=>f.captureId==='capture-red'),replacement=project.frames.find(f=>f.captureId==='capture-blue');
  await store.setFrame(project.id,replacement.id,{referenceId:'red'});
  assert.equal(replacement.referenceId,'red');assert.equal(old.referenceId,null);assert.equal(old.status,'unmatched');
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
  const otherId=randomUUID();await fs.copyFile(path.join(assets,capFile),path.join(assets,otherId+'.png'));db.captures.push({id:otherId,name:'Другой кадр',filename:otherId+'.png',width:40,height:60});await store.addSources(project.id,{captureIds:[otherId]});
  const command=path.join(dir,'fake-codex');
  await fs.writeFile(command,`#!/usr/bin/env node\nconst fs=require('fs');const a=process.argv.slice(2);if(a[0]!=='exec'||!a[1].startsWith('Сравни три прикреплённых изображения'))process.exit(11);if(a.filter(x=>x==='--image').length!==3)process.exit(12);process.stdin.resume();process.stdin.on('end',()=>fs.writeFileSync(a[a.indexOf('--output-last-message')+1],JSON.stringify({conclusion:'issues',summary:'Найдено отличие кнопки',findings:[{element:'Кнопка',expected:'40 px',actual:'30 px',difference:'Уже на 10 px',severity:'medium'}]})));\n`,{mode:0o755});
  process.env.SVERKA_CODEX_BIN=command;
  assert.equal((await store.runCodex(project.id,()=>{},{frameIds:[project.frames[0].id]})).count,1);
  assert.equal(project.frames[0].findings[0].difference,'Уже на 10 px');assert.equal(project.frames[0].reviewConclusion,'issues');
  assert.equal(project.frames[1].agentReviewedAt,null,'confirmation checks only the selected pair');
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

test('skipped capture is absent from the final filmstrip',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-skipped-test-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const refId=randomUUID(),usedId=randomUUID(),skippedId=randomUUID();
  const refImage=await sharp({create:{width:80,height:60,channels:3,background:'#ffffff'}}).png().toBuffer();
  const usedImage=await sharp({create:{width:80,height:60,channels:3,background:'#eeeeee'}}).png().toBuffer();
  const skippedImage=await sharp({create:{width:80,height:60,channels:3,background:'#ff0000'}}).png().toBuffer();
  await Promise.all([[refId,refImage],[usedId,usedImage],[skippedId,skippedImage]].map(([id,bytes])=>fs.writeFile(path.join(assets,id+'.png'),bytes)));
  const db={references:[{id:refId,name:'Макет',filename:refId+'.png',width:80,height:60}],captures:[{id:usedId,name:'Нужный кадр',filename:usedId+'.png',width:80,height:60},{id:skippedId,name:'Пропущенный кадр',filename:skippedId+'.png',width:80,height:60}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();await store.configureAgent({provider:'external'});
  const p=await store.create('Пропуски');await store.addSources(p.id,{referenceIds:[refId],captureIds:[usedId,skippedId]});
  await store.setFrame(p.id,p.frames[0].id,{referenceId:refId});await store.setFrame(p.id,p.frames[1].id,{status:'skipped'});
  await store.importAgent(p.id,{frames:[{frameId:p.frames[0].id,conclusion:'none',findings:[]}]});
  const audit=await store.audit(p.id),html=await fs.readFile(store.reportPath(audit.id),'utf8');
  assert.match(html,/Нужный кадр/);assert.doesNotMatch(html,/Пропущенный кадр/);
  assert.ok(!html.includes(skippedImage.toString('base64')));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('audit shows content swaps separately and masks their interior while retaining moved geometry',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-audit-visual-test-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const refId=randomUUID(),capId=randomUUID();
  const png=async(color,x)=>sharp({create:{width:80,height:60,channels:3,background:'#ffffff'}}).composite([{input:Buffer.from(`<svg width="80" height="60"><rect x="10" y="10" width="20" height="20" fill="${color}"/><rect x="${x}" y="20" width="12" height="12" fill="#222222"/></svg>`),left:0,top:0}]).png().toBuffer();
  await fs.writeFile(path.join(assets,refId+'.png'),await png('#ff0000',50));
  await fs.writeFile(path.join(assets,capId+'.png'),await png('#0000ff',54));
  const db={references:[{id:refId,name:'Макет',filename:refId+'.png',width:80,height:60,containers:[{x:50,y:20,width:12,height:12}]}],captures:[{id:capId,name:'Кадр',filename:capId+'.png',width:80,height:60,containers:[{x:54,y:20,width:12,height:12}]}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();await store.configureAgent({provider:'external'});
  const p=await store.create('Данные и геометрия');await store.addSources(p.id,{referenceIds:[refId],captureIds:[capId]});await store.setFrame(p.id,p.frames[0].id,{referenceId:refId});
  await store.importAgent(p.id,{frames:[{frameId:p.frames[0].id,conclusion:'issues',findings:[{element:'Кнопка',expected:'x=50, ширина 12',actual:'x=54, ширина 12',difference:'Сдвиг на 4 px',severity:'medium',referenceRect:{x:50,y:20,width:12,height:12},captureRect:{x:54,y:20,width:12,height:12}}],dataDifferences:[{kind:'image',element:'Фото',expected:'Красное',actual:'Синее',referenceRect:{x:10,y:10,width:20,height:20},captureRect:{x:10,y:10,width:20,height:20}}]}]});
  const audit=await store.audit(p.id),html=await fs.readFile(store.reportPath(audit.id),'utf8');
  assert.match(html,/Различия данных/);assert.match(html,/Фото/);assert.match(html,/не значим/i);
  assert.match(html,/Положение X: 50 → 54 px/);assert.match(html,/Наложение/);
  const mask=html.match(/alt="Маска отличий оформления" src="data:image\/png;base64,([^"]+)"/);
  assert.ok(mask,'final report embeds the visual difference mask');
  const {data,info}=await sharp(Buffer.from(mask[1],'base64')).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(data[(20*info.width+20)*info.channels+3],0,'different photo interior is excluded');
  assert.ok(data[(25*info.width+50)*info.channels+3]>0,'moved button remains in the mask');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('uncertain screen states do not turn automatic geometry measurements into defects',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-uncertain-test-'));
 try{
  const a=await sharp({create:{width:80,height:60,channels:3,background:'#fff'}}).png().toBuffer();
  const b=await sharp({create:{width:80,height:60,channels:3,background:'#eee'}}).png().toBuffer();
  await fs.writeFile(path.join(dir,'a.png'),a);await fs.writeFile(path.join(dir,'b.png'),b);
  const db={references:[{id:'ref',name:'Макет',filename:'a.png',width:80,height:60,containers:[{x:10,y:10,width:20,height:20}]}],captures:[{id:'cap',name:'Кадр',filename:'b.png',width:80,height:60,containers:[{x:20,y:10,width:20,height:20}]}]};
  const project={name:'Разные состояния',frames:[{captureId:'cap',referenceId:'ref',status:'confirmed',reviewConclusion:'uncertain',findings:[],dataDifferences:[]}]};
  const html=await buildStudioReport({project,db,assets:dir});
  assert.match(html,/Сопоставимость не подтверждена/);
  assert.match(html,/Наложение/);
  assert.doesNotMatch(html,/Геометрия контейнера/);
  assert.match(html,/не список дефектов/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('review workflow keeps edits and exports only confirmed comments',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-review-test-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const refId=randomUUID(),capId=randomUUID(),refBytes=await sharp({create:{width:80,height:60,channels:3,background:'#fff'}}).png().toBuffer(),capBytes=await sharp({create:{width:80,height:60,channels:3,background:'#ddd'}}).png().toBuffer();
  await fs.writeFile(path.join(assets,refId+'.png'),refBytes);await fs.writeFile(path.join(assets,capId+'.png'),capBytes);
  const db={references:[{id:refId,name:'Макет',filename:refId+'.png',width:80,height:60}],captures:[{id:capId,name:'Кадр',filename:capId+'.png',width:80,height:60}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();await store.configureAgent({provider:'external'});
  const p=await store.create('Редактура');await store.addSources(p.id,{referenceIds:[refId],captureIds:[capId]});const f=p.frames[0];await store.setFrame(p.id,f.id,{referenceId:refId});
  await store.importAgent(p.id,{frames:[{frameId:f.id,conclusion:'issues',findings:[{element:'Кнопка',expected:'Внизу',actual:'Выше',difference:'Сдвинута вверх',severity:'medium',referenceRect:{x:10,y:10,width:20,height:10},captureRect:{x:10,y:5,width:20,height:10}},{element:'Лишняя линия',difference:'Артефакт',severity:'low'}],dataDifferences:[{kind:'text',element:'Имя',expected:'Анна',actual:'Мария',referenceRect:{x:10,y:30,width:20,height:8},captureRect:{x:10,y:30,width:20,height:8}}]}]});
  await store.prepareReview(p.id);
  assert.equal(p.reviewItems.length,3);
  await assert.rejects(store.finalize(p.id),/Проверьте все различия/);
  const button=p.reviewItems.find(x=>x.title==='Кнопка'),line=p.reviewItems.find(x=>x.title==='Лишняя линия'),name=p.reviewItems.find(x=>x.title==='Имя');
  await store.updateReviewItem(p.id,button.id,{title:'Основная кнопка',description:'Кнопка выше макета на 5 px',status:'confirmed'});
  await store.updateReviewItem(p.id,line.id,{status:'removed'});
  await store.updateReviewItem(p.id,name.id,{status:'confirmed'});
  const final=await store.finalize(p.id),html=await fs.readFile(store.reportPath(final.id),'utf8');
  assert.match(html,/Кнопка выше макета на 5 px/);assert.match(html,/Различие данных/);
  assert.doesNotMatch(html,/Лишняя линия|Артефакт/);
  assert.equal(final.mode,'final');assert.equal(final.frames,1);assert.equal(final.pairs,1);
  await store.importAgent(p.id,{frames:[{frameId:f.id,conclusion:'issues',findings:[],dataDifferences:[{kind:'text',element:'Надпись имени',expected:'Анна',actual:'Мария',referenceRect:{x:10,y:30,width:20,height:8},captureRect:{x:10,y:30,width:20,height:8}}]}]});
  await store.prepareReview(p.id,{force:true});assert.equal(p.reviewItems.length,1);assert.equal(p.reviewItems[0].status,'confirmed');assert.equal(p.reviewItems[0].title,'Имя');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('final report includes only approved screens and offers each remark separately',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-final-report-test-'));
 try{
  const picture=await sharp({create:{width:80,height:60,channels:3,background:'#eee'}}).png().toBuffer();
  for(const name of ['ref.png','cap.png','other.png'])await fs.writeFile(path.join(dir,name),picture);
  const db={references:[{id:'ref',name:'Макет',filename:'ref.png',width:80,height:60}],captures:[{id:'cap',name:'Кадр с замечанием',filename:'cap.png',width:80,height:60},{id:'other',name:'Кадр без замечаний',filename:'other.png',width:80,height:60}]};
  const p={name:'Сценарий',reviewPreparedAt:'now',frames:[{id:'one',captureId:'cap',referenceId:'ref',status:'confirmed',timecode:'00:01',reviewConclusion:'uncertain',dataDifferences:[]},{id:'two',captureId:'other',referenceId:'ref',status:'confirmed',timecode:'00:02',reviewConclusion:'uncertain',dataDifferences:[]}],reviewItems:[{id:'note',frameId:'one',status:'confirmed',category:'layout',title:'Кнопка',description:'Опустить на 2 px',expected:'На y=10',actual:'На y=8',referenceRect:{x:10,y:10,width:30,height:15},captureRect:{x:10,y:8,width:30,height:15}}]};
  const html=await buildStudioReport({project:p,db,assets:dir});
  assert.equal((html.match(/class="pair"/g)||[]).length,1);assert.match(html,/class="report-grid"/);assert.match(html,/Красная маска различий/);assert.match(html,/class="screen mask-view"/);assert.match(html,/class="mask" src="data:image\/png;base64,/);
  assert.doesNotMatch(html,/data-copy-note|Скопировать|Наложение · 50%/);assert.match(html,/data-save-note=/);assert.match(html,/aria-label="Сохранить замечание отдельно"/);assert.match(html,/01 · 00:01 → Макет/);assert.match(html,/script-src 'sha256-/);
  assert.doesNotMatch(html,/Кадр без замечаний|Сопоставимость не подтверждена|Нужна ручная оценка/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('different widths are compared after both width normalizations',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-width-test-'));
 try{
  const a=await sharp({create:{width:80,height:60,channels:3,background:'#fff'}}).composite([{input:Buffer.from('<svg width="80" height="60"><rect x="20" y="15" width="30" height="20" fill="black"/></svg>'),left:0,top:0}]).png().toBuffer();
  await fs.writeFile(path.join(dir,'a.png'),a);await sharp(a).resize(160,120,{kernel:'nearest'}).png().toFile(path.join(dir,'b.png'));
  const result=await compareStudioPair({filename:'a.png',width:80,height:60},{filename:'b.png',width:160,height:120},{dataDifferences:[]},dir);
  assert.equal(result.result.status,'compared');assert.equal(result.attempts.length,2);
  assert.match(result.note,/ширин/);assert.ok(result.result.diffMask);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('button text is measured relative to its own button at a two pixel offset',async()=>{
 const picture=async(y)=>sharp({create:{width:100,height:90,channels:3,background:'#eeeeee'}}).composite([{input:Buffer.from(`<svg width="100" height="90"><rect x="20" y="35" width="60" height="28" rx="14" fill="#222"/><rect x="39" y="${y}" width="22" height="6" fill="white"/></svg>`),left:0,top:0}]).png().toBuffer();
 const found=await reviewControlText(await picture(46),await picture(44));
 assert.equal(found.length,1);
 assert.match(found[0].description,/выше на 2 px/);
 assert.equal(found[0].referenceRect.y,46);
 assert.equal(found[0].captureRect.y,44);
});

test('moving the whole button does not create a false inner-text finding',async()=>{
 const picture=async(buttonY,textY)=>sharp({create:{width:100,height:100,channels:3,background:'#eee'}}).composite([{input:Buffer.from(`<svg width="100" height="100"><rect x="20" y="${buttonY}" width="60" height="28" rx="14" fill="#222"/><rect x="39" y="${textY}" width="22" height="6" fill="white"/></svg>`),left:0,top:0}]).png().toBuffer();
 assert.deepEqual(await reviewControlText(await picture(35,46),await picture(42,53)),[]);
});
