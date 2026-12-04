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

test('near-identical designs share a matching capture and offer independent hiding',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-similar-designs-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  for(const file of ['design-a.png','design-b.png','capture.png'])await sharp({create:{width:393,height:852,channels:3,background:'#f9faf9'}}).png().toFile(path.join(assets,file));
  const db={references:[{id:'a',name:'Статус заказа',filename:'design-a.png',width:393,height:852},{id:'b',name:'Статус заказа',filename:'design-b.png',width:393,height:852}],captures:[{id:'shot',name:'Статус заказа',filename:'capture.png',width:393,height:852}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init(),project=await store.create('Похожие макеты');
  await store.addSources(project.id,{referenceIds:['a','b'],captureIds:['shot']});
  assert.equal(project.frames.filter(frame=>frame.status==='confirmed').length,2);
  assert.deepEqual(new Set(project.frames.map(frame=>frame.referenceId)),new Set(['a','b']));
  assert.deepEqual(new Set(project.frames.map(frame=>frame.captureId)),new Set(['shot']));
  assert.equal(project.similarReferences.b.referenceId,'a');
  await store.suggest(project.id);assert.equal(project.frames.filter(frame=>frame.status==='confirmed').length,2);
  await store.setFrame(project.id,project.frames.find(frame=>frame.referenceId==='b').id,{referenceId:null});
  assert.equal(project.frames.find(frame=>frame.referenceId==='b'),undefined);
  await store.assignCaptureToReference(project.id,{referenceId:'b',captureId:'shot'});
  assert.equal(project.frames.find(frame=>frame.referenceId==='b').captureId,'shot');
  await store.setReferenceVisibility(project.id,{referenceId:'b',hidden:true});
  assert.deepEqual(project.hiddenReferenceIds,['b']);
  assert.equal(project.frames.find(frame=>frame.referenceId==='a').status,'confirmed');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('a duplicate design does not keep a weaker automatic capture',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-duplicate-capture-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  for(const file of ['a.png','b.png','good.png','other.png'])await sharp({create:{width:393,height:852,channels:3,background:'#fafafa'}}).png().toFile(path.join(assets,file));
  const db={references:[{id:'a',name:'Статус заказа',filename:'a.png',width:393,height:852},{id:'b',name:'Статус заказа',filename:'b.png',width:393,height:852}],captures:[{id:'good',name:'Статус заказа',filename:'good.png',width:393,height:852},{id:'other',name:'Статус заказа',filename:'other.png',width:393,height:852}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init(),project=await store.create('Дубли');
  await store.addSources(project.id,{referenceIds:['a','b'],captureIds:['good','other']});
  assert.equal(new Set(project.frames.filter(frame=>frame.status==='confirmed').map(frame=>frame.captureId)).size,1);
  assert.deepEqual(new Set(project.frames.filter(frame=>frame.status==='confirmed').map(frame=>frame.referenceId)),new Set(['a','b']));
  assert.equal(project.frames.filter(frame=>frame.status==='confirmed').length,2);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('source search scans the original video and returns ranked previews without changing pairs',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-source-search-test-'));
 try{
  await fs.mkdir(path.join(dir,'assets'));await fs.mkdir(path.join(dir,'videos'));
  await sharp({create:{width:393,height:852,channels:3,background:'#0000ff'}}).png().toFile(path.join(dir,'assets','design.png'));
  const video=path.join(dir,'videos','video.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=red:s=394x852:d=2:r=1','-f','lavfi','-i','color=c=blue:s=394x852:d=2:r=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-pix_fmt','yuv420p','-y',video],{timeout:15000});
  const db={references:[{id:'design',name:'Синий экран',filename:'design.png',width:393,height:852}],captures:[],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const project=await store.create('Поиск');project.referenceIds=['design'];project.video={id:'video',name:'video.mp4',duration:4,captureWidth:393};
  const result=await store.searchVideo(project.id,{referenceId:'design'});
  assert.ok(result.scanned>=4);assert.ok(result.candidates[0].seconds>=2);assert.ok(result.candidates.every(candidate=>candidate.seconds>=2));assert.match(result.candidates[0].image,/^data:image\/jpeg;base64,/);
  assert.equal(project.frames.length,0);assert.equal(db.captures.length,0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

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

test('a suggested pair is checked by default, can be unchecked, and a design can be hidden without a capture',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-pair-visibility-test-'));
 try{
  const db={references:[{id:'design-a',name:'Корзина'},{id:'design-b',name:'Главная'}],captures:[{id:'shot-a',name:'Открыть корзину'}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Проверка');p.referenceIds=['design-a','design-b'];p.captureIds=['shot-a'];p.referenceSuggestions={'design-a':[{frameId:'frame-a',score:94}]};
  p.frames=[{id:'frame-a',captureId:'shot-a',referenceId:null,status:'unmatched',suggestions:[],findings:[]}];
  assert.equal((await store.acceptSuggestedPairs(p.id)).count,1);
  assert.equal(p.frames[0].referenceId,'design-a');assert.equal(p.frames[0].status,'confirmed');
  await store.setFrame(p.id,'frame-a',{referenceId:null});
  assert.deepEqual(p.frames[0].rejectedReferenceIds,['design-a']);
  assert.equal((await store.acceptSuggestedPairs(p.id)).count,0);
  await store.setReferenceVisibility(p.id,{referenceId:'design-b',hidden:true});
  assert.deepEqual(p.hiddenReferenceIds,['design-b']);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.deepEqual(reloaded.get(p.id).hiddenReferenceIds,['design-b']);
  await reloaded.setReferenceVisibility(p.id,{referenceId:'design-b',hidden:false});
  assert.deepEqual(reloaded.get(p.id).hiddenReferenceIds,[]);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('an implementation without a design can be hidden and restored without a frame',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-capture-visibility-test-'));
 try{
  const db={references:[],captures:[{id:'shot-only',name:'Отдельный экран'}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Скрин');p.captureIds=['shot-only'];
  await store.setCaptureVisibility(p.id,{captureId:'shot-only',hidden:true});
  assert.deepEqual(p.hiddenCaptureIds,['shot-only']);assert.equal(p.frames.length,0);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.deepEqual(reloaded.get(p.id).hiddenCaptureIds,['shot-only']);
  await reloaded.setCaptureVisibility(p.id,{captureId:'shot-only',hidden:false});
  assert.deepEqual(reloaded.get(p.id).hiddenCaptureIds,[]);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('manual remarks on unpaired screens reach the final report while hidden screens do not',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-unpaired-report-test-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  await sharp({create:{width:40,height:60,channels:3,background:'#eee'}}).png().toFile(path.join(assets,'design.png'));
  await sharp({create:{width:40,height:60,channels:3,background:'#ddd'}}).png().toFile(path.join(assets,'capture.png'));
  const db={references:[{id:'design-only',name:'Экран дизайна',filename:'design.png',width:40,height:60}],captures:[{id:'capture-only',name:'Экран реализации',filename:'capture.png',width:40,height:60}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Ручные замечания');p.referenceIds=['design-only'];p.captureIds=['capture-only'];p.frames=[{id:'frame-only',captureId:'capture-only',referenceId:null,status:'unmatched'}];
  const design=await store.addManualFinding(p.id,{targetKind:'reference',imageId:'design-only',title:'Нет реализации',description:'Нужное состояние отсутствует'});
  const capture=await store.addManualFinding(p.id,{targetKind:'capture',imageId:'capture-only',title:'Нет макета',description:'Для состояния не добавлен дизайн'});
  await store.configureAgent({provider:'codex'});assert.equal(store.agentBundle(p.id).frames.length,0);
  await assert.rejects(store.runCodex(p.id),/Сначала подтвердите пары/);
  await store.updateReviewItem(p.id,design.id,{status:'confirmed'});await store.updateReviewItem(p.id,capture.id,{status:'confirmed'});
  await store.setReferenceVisibility(p.id,{referenceId:'design-only',hidden:true});
  const report=await store.finalize(p.id),html=await fs.readFile(store.reportPath(report.id),'utf8');
  assert.equal(report.comments,1);assert.match(html,/Нет макета/);assert.doesNotMatch(html,/Нет реализации/);
  await store.setCaptureVisibility(p.id,{captureId:'capture-only',hidden:true});
  const hiddenReport=await store.finalize(p.id),hiddenHtml=await fs.readFile(store.reportPath(hiddenReport.id),'utf8');
  assert.equal(hiddenReport.comments,0);assert.doesNotMatch(hiddenHtml,/Для состояния не добавлен дизайн/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('audit findings appear one pair at a time and keep earlier review decisions',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-progressive-review-test-'));
 try{
  const db={references:[{id:'ref-1',name:'Первый макет',width:40,height:60},{id:'ref-2',name:'Второй макет',width:40,height:60}],captures:[{id:'cap-1',name:'Первый экран',width:42,height:60},{id:'cap-2',name:'Второй экран',width:42,height:60}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init(),p=await store.create('Поэтапный аудит');
  p.referenceIds=['ref-1','ref-2'];p.captureIds=['cap-1','cap-2'];
  p.frames=[{id:'frame-1',captureId:'cap-1',referenceId:'ref-1',status:'confirmed',agentReviewedAt:'today',findings:[{element:'Кнопка 1',difference:'Смещение 1'}]},{id:'frame-2',captureId:'cap-2',referenceId:'ref-2',status:'confirmed',agentReviewedAt:null,findings:[{element:'Кнопка 2',difference:'Смещение 2'}]}];
  const first=await store.prepareReviewFrame(p.id,'frame-1');assert.equal(first.length,1);assert.equal(p.reviewItems.length,1);
  await store.updateReviewItem(p.id,first[0].id,{status:'confirmed',title:'Исправить кнопку 1'});
  p.frames[1].agentReviewedAt='today';const second=await store.prepareReviewFrame(p.id,'frame-2');
  assert.equal(second.length,1);assert.equal(p.reviewItems.length,2);
  assert.equal(p.reviewItems.find(x=>x.frameId==='frame-1').title,'Исправить кнопку 1');
  assert.equal(p.reviewItems.find(x=>x.frameId==='frame-1').status,'confirmed');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('replacing either image updates the selected pair without adding a frame',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-replace-test-'));
 try{
  const db={references:[{id:'design-old'},{id:'design-new'}],captures:[{id:'shot-old'},{id:'shot-new'}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Замена');
  p.referenceIds=['design-old'];p.captureIds=['shot-old'];p.referenceSuggestions={};p.frames=[{id:'frame-1',captureId:'shot-old',referenceId:'design-old',status:'confirmed',findings:[{element:'Кнопка'}],agentReviewedAt:'today',suggestions:[]}];
  p.reviewPreparedAt='today';
  await store.replaceFrameImage(p.id,'frame-1',{kind:'capture',imageId:'shot-new'});
  assert.equal(p.frames.length,1);assert.equal(p.frames[0].captureId,'shot-new');assert.equal(p.frames[0].referenceId,'design-old');assert.equal(p.frames[0].agentReviewedAt,null);assert.equal(p.reviewPreparedAt,null);
  await store.replaceFrameImage(p.id,'frame-1',{kind:'reference',imageId:'design-new'});
  assert.equal(p.frames.length,1);assert.equal(p.frames[0].referenceId,'design-new');assert.equal(p.frames[0].status,'confirmed');
  assert.deepEqual(p.captureIds,['shot-old','shot-new']);assert.deepEqual(p.referenceIds,['design-old','design-new']);
  await assert.rejects(store.replaceFrameImage(p.id,'frame-1',{kind:'capture',imageId:'missing'}),/Скрин не найден/);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.equal(reloaded.get(p.id).frames[0].captureId,'shot-new');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('removing sources detaches only this project and clears affected pairs',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-remove-source-test-'));
 try{
  const db={references:[{id:'design-a'},{id:'design-b'}],captures:[{id:'shot-a'},{id:'shot-b'}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Текущий'),other=await store.create('Другой');
  p.referenceIds=['design-a','design-b'];p.captureIds=['shot-a','shot-b'];p.referenceSuggestions={'design-a':[{frameId:'frame-a'}]};
  p.frames=[{id:'frame-a',captureId:'shot-a',referenceId:'design-a',status:'confirmed',suggestions:[{referenceId:'design-a'}],findings:[{element:'Кнопка'}],agentReviewedAt:'today'},{id:'frame-b',captureId:'shot-b',referenceId:null,status:'suggested',suggestions:[{referenceId:'design-a'}]}];
  other.referenceIds=['design-a'];other.captureIds=['shot-a'];other.referenceSuggestions={};other.frames=[{id:'other-frame',captureId:'shot-a',referenceId:'design-a',status:'confirmed'}];
  await store.removeSource(p.id,{kind:'reference',imageId:'design-a'});
  assert.deepEqual(p.referenceIds,['design-b']);assert.equal(p.frames[0].referenceId,null);assert.equal(p.frames[0].status,'unmatched');assert.equal(p.frames[0].agentReviewedAt,null);assert.equal(p.frames[1].status,'unmatched');
  assert.equal(other.frames[0].referenceId,'design-a');assert.equal(db.references.length,2);
  await store.removeSource(p.id,{kind:'capture',imageId:'shot-b'});
  assert.deepEqual(p.captureIds,['shot-a']);assert.deepEqual(p.frames.map(f=>f.id),['frame-a']);assert.equal(db.captures.length,2);
  await assert.rejects(store.removeSource(p.id,{kind:'capture',imageId:'shot-b'}),/не добавлен/);
  const reloaded=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  assert.deepEqual(reloaded.get(p.id).frames.map(f=>f.id),['frame-a']);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('design-first pairing can attach a capture and replace its design',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-design-pair-test-'));
 try{
  const db={references:[{id:'design-a'},{id:'design-b'}],captures:[{id:'shot-a'},{id:'shot-b'}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  const p=await store.create('Пары');p.referenceIds=['design-a'];p.captureIds=['shot-a'];p.referenceSuggestions={};
  p.frames=[{id:'frame-a',captureId:'shot-a',referenceId:null,status:'unmatched',suggestions:[],findings:[],agentReviewedAt:null}];
  const attached=await store.assignCaptureToReference(p.id,{referenceId:'design-a',captureId:'shot-a'});
  assert.equal(attached.id,'frame-a');assert.equal(attached.status,'confirmed');assert.equal(p.frames.length,1);
  await store.replaceReferenceSource(p.id,{oldReferenceId:'design-a',newReferenceId:'design-b'});
  assert.deepEqual(p.referenceIds,['design-b']);assert.equal(p.frames[0].referenceId,'design-b');
  const replaced=await store.assignCaptureToReference(p.id,{referenceId:'design-b',captureId:'shot-b'});
  assert.equal(replaced.id,'frame-a');assert.equal(replaced.captureId,'shot-b');assert.equal(p.frames.length,1);
  assert.deepEqual(p.captureIds,['shot-a','shot-b']);
  await store.replaceUnpairedCaptureSource(p.id,{oldCaptureId:'shot-a',newCaptureId:'shot-b'});
  assert.deepEqual(p.captureIds,['shot-b']);
  await assert.rejects(store.assignCaptureToReference(p.id,{referenceId:'design-a',captureId:'shot-a'}),/не добавлен/);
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
  await store.setFrame(project.id,project.frames[0].id,{referenceId:'red'});
  project.reviewPreparedAt='today';
  await store.suggest(project.id);
  assert.equal(project.reviewPreparedAt,'today');
  assert.equal(project.frames[0].referenceId,'red');
  assert.equal(project.frames[0].matchedAutomatically,false);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('URL screens with conflicting scenario names are not confirmed from visual similarity alone',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-name-conflict-'));
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  await sharp({create:{width:320,height:640,channels:3,background:'#ffffff'}}).png().toFile(path.join(assets,'same.png'));
  const db={references:[{id:'tips',name:'Оставить чаевые',filename:'same.png',width:320,height:640}],captures:[{id:'add-product',name:'Добавить товар в корзину',source:'url',filename:'same.png',width:320,height:640}],reports:[]};
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init(),project=await store.create('Проверка названий');
  await store.addSources(project.id,{referenceIds:['tips'],captureIds:['add-product']});
  assert.equal(project.frames[0].referenceId,null);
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
  await assert.rejects(store.runCodex(project.id,()=>{},{force:true}),error=>{
   assert.match(error.safeMessage,/Codex не смог проверить пару 1/);
   assert.doesNotMatch(error.safeMessage,/private path|Command failed|--image/);
   return true;
  });
  await fs.writeFile(command,'#!/usr/bin/env node\nsetTimeout(()=>{},10000);\n',{mode:0o755});
  const controller=new AbortController(),started=Date.now();setTimeout(()=>controller.abort(),150);
  const stopped=await store.runCodex(project.id,()=>{},{signal:controller.signal,force:true});
  assert.equal(stopped.stopped,true);assert.ok(Date.now()-started<3000,'stopping should terminate the running Codex process');
 }finally{
  if(previous===undefined)delete process.env.SVERKA_CODEX_BIN;else process.env.SVERKA_CODEX_BIN=previous;
  await fs.rm(dir,{recursive:true,force:true});
 }
});

test('quick audit runs two pairs together, reuses unchanged results, and detailed audit reruns them',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-parallel-audit-'));
 const previous=process.env.SVERKA_CODEX_BIN;
 try{
  const assets=path.join(dir,'assets');await fs.mkdir(assets);
  const db={references:[],captures:[],reports:[]};
  for(let i=0;i<2;i++)for(const kind of ['reference','capture']){
   const id=randomUUID(),filename=id+'.png';
   await sharp({create:{width:40,height:60,channels:3,background:i?'#eee':'#ddd'}}).png().toFile(path.join(assets,filename));
   db[kind==='reference'?'references':'captures'].push({id,name:`${kind} ${i}`,filename,width:40,height:60});
  }
  const store=await new StudioStore({dataDir:dir,db:()=>db,saveDb:async()=>{}}).init();
  await store.configureAgent({provider:'codex'});
  const project=await store.create('Параллельный аудит');
  project.referenceIds=db.references.map(x=>x.id);project.captureIds=db.captures.map(x=>x.id);
  project.frames=db.captures.map((capture,i)=>({id:randomUUID(),captureId:capture.id,referenceId:db.references[i].id,status:'confirmed',findings:[]}));
  const command=path.join(dir,'fake-codex'),log=path.join(dir,'calls.log'),gate=path.join(dir,'gate');await fs.writeFile(gate,'1');
  await fs.writeFile(command,`#!/usr/bin/env node
const fs=require('fs');const a=process.argv.slice(2),log=${JSON.stringify(log)},gate=${JSON.stringify(gate)};
fs.appendFileSync(log,JSON.stringify({quick:a[1].startsWith('Быстрый аудит'),images:a.filter(x=>x==='--image').length})+'\\n');
const done=()=>fs.writeFileSync(a[a.indexOf('--output-last-message')+1],JSON.stringify({conclusion:'issues',summary:'Проверено',findings:[],dataDifferences:[{kind:'text',element:'Текст',expected:'А',actual:'Б',referenceRect:null,captureRect:null}]}));
if(fs.existsSync(gate)){const started=Date.now(),timer=setInterval(()=>{if(fs.readFileSync(log,'utf8').trim().split('\\n').length>=2){clearInterval(timer);done();}else if(Date.now()-started>1200){clearInterval(timer);process.exit(13);}},20);}else done();
`,{mode:0o755});
  process.env.SVERKA_CODEX_BIN=command;
  const first=await store.runCodex(project.id,()=>{},{mode:'quick'});
  assert.deepEqual({count:first.count,analyzed:first.analyzed,reused:first.reused},{count:2,analyzed:2,reused:0});
  assert.ok(project.frames.every(x=>x.auditMode==='quick'&&x.dataDifferences.length===0));
  assert.deepEqual((await store.prepareReview(project.id,{force:true})).map(x=>x.category),[]);
  await fs.rm(gate);
  const second=await store.runCodex(project.id,()=>{},{mode:'quick'});
  assert.deepEqual({analyzed:second.analyzed,reused:second.reused},{analyzed:0,reused:2});
  await sharp({create:{width:40,height:60,channels:3,background:'#abc'}}).png().toFile(path.join(assets,db.captures[0].filename));
  const changed=await store.runCodex(project.id,()=>{},{mode:'quick'});
  assert.deepEqual({analyzed:changed.analyzed,reused:changed.reused},{analyzed:1,reused:1});
  const detailed=await store.runCodex(project.id,()=>{},{mode:'detailed'});
  assert.deepEqual({analyzed:detailed.analyzed,reused:detailed.reused},{analyzed:2,reused:0});
  assert.ok(project.frames.every(x=>x.auditMode==='detailed'&&x.dataDifferences.length===1));
  const calls=(await fs.readFile(log,'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.map(x=>x.images),[2,2,2,3,3]);
 }finally{if(previous===undefined)delete process.env.SVERKA_CODEX_BIN;else process.env.SVERKA_CODEX_BIN=previous;await fs.rm(dir,{recursive:true,force:true});}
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
