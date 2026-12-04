import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import sharp from 'sharp';
import {rank,options} from './compare.mjs';
import {assignPairs,textSimilarities,pairConfidence,screenState,screenStatesCompatible,suitableSourceCandidate} from './matching.mjs';
import {recognizeScreens} from './screen-text.mjs';
import {crawl} from './crawler.mjs';
import {comparisonBoard} from './comparison-board.mjs';
import {buildStudioReport,reviewedReportFrames,reviewedManualScreens} from './studio-report.mjs';
import {collectReviewItems,upgradeReviewDescriptions,sameReviewEvidence} from './studio-review.mjs';

const exec=promisify(execFile);
function execCodex(command,args,options){return new Promise((resolve,reject)=>{const child=execFile(command,args,options,(error,stdout,stderr)=>{if(error){error.stderr=stderr;reject(error);}else resolve({stdout,stderr});});child.stdin.end();});}
const stamp=()=>new Date().toISOString();
const validId=s=>/^[a-f0-9-]{36}$/.test(s||'');
const timecode=s=>{const n=Math.max(0,Math.round(Number(s)||0));return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;};
const matchTokens=value=>(String(value||'').toLowerCase().match(/[a-zа-яё0-9]+/g)||[]).filter(x=>x.length>=4&&!['экран','кадр','скрин','макет','снимок'].includes(x)&&x.slice(0,5)!=='добав').map(x=>x.slice(0,5));
const plausibleCandidate=(reference,capture,suggestion)=>suggestion?.confident===true||(!('confident'in(suggestion||{}))&&Number(suggestion?.score)>=88&&(Number(suggestion.score)>=97||matchTokens(reference?.name).some(x=>matchTokens(capture?.name).includes(x))));
const cleanRect=r=>r&&['x','y','width','height'].every(k=>Number.isFinite(Number(r[k])))&&Number(r.width)>0&&Number(r.height)>0?Object.fromEntries(['x','y','width','height'].map(k=>[k,Math.round(Number(r[k])*10)/10])):null;
const contentDifferences=items=>{if(!Array.isArray(items)||items.length>100)throw Error('Слишком много различий данных');return items.map(x=>({kind:x.kind==='text'?'text':'image',element:String(x.element||'Элемент').slice(0,160),expected:String(x.expected||'').slice(0,1000),actual:String(x.actual||'').slice(0,1000),referenceRect:cleanRect(x.referenceRect),captureRect:cleanRect(x.captureRect)}));};
function clearReview(frame){frame.findings=[];frame.dataDifferences=[];frame.agentReviewedAt=null;frame.reviewConclusion=null;frame.reviewSummary=null;frame.reportId=null;frame.auditFingerprint=null;frame.auditMode=null;}
function clearPair(frame,status='unmatched'){clearReview(frame);frame.referenceId=null;frame.status=status;frame.matchedAutomatically=false;frame.matchScore=null;}
function mergeReviewItems(oldItems,proposed){const previous=new Map(oldItems.map(x=>[x.sourceKey,x])),used=new Set();return proposed.map(x=>{const old=previous.get(x.sourceKey)||oldItems.find(item=>!used.has(item.id)&&sameReviewEvidence(item,x));if(!old)return x;used.add(old.id);return {...x,id:old.id,title:old.title,description:old.description,status:old.status};});}
async function similarDesignGroups(references,states,assets){
 const samples=await Promise.all(references.map(async reference=>{try{return await sharp(path.join(assets,reference.filename)).resize(40,72,{fit:'fill'}).removeAlpha().raw().toBuffer();}catch{return null;}}));
 const parent=references.map((_,index)=>index),root=index=>{while(parent[index]!==index)index=parent[index];return index;};
 for(let left=0;left<references.length;left++)for(let right=left+1;right<references.length;right++){
  const a=references[left],b=references[right],x=samples[left],y=samples[right];
  if(!x||!y||x.length!==y.length||String(a.name||'').trim().toLowerCase()!==String(b.name||'').trim().toLowerCase())continue;
  if(states[left]&&states[right]&&states[left]!==states[right])continue;
  if(Math.abs((a.width||0)-(b.width||0))>8||Math.abs((a.height||0)-(b.height||0))>24)continue;
  let difference=0;for(let pixel=0;pixel<x.length;pixel++)difference+=Math.abs(x[pixel]-y[pixel]);
  if(difference/x.length/255<=0.003)parent[root(right)]=root(left);
 }
 const groups=new Map();for(let index=0;index<references.length;index++){const key=root(index);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(references[index].id);}
 return [...groups.values()].filter(group=>group.length>1);
}

export class StudioStore{
 constructor({dataDir,db,saveDb}){this.dataDir=dataDir;this.assets=path.join(dataDir,'assets');this.db=db;this.saveDb=saveDb;this.file=path.join(dataDir,'studio.json');this.reportsDir=path.join(dataDir,'studio-reports');this.videosDir=path.join(dataDir,'videos');this.projects=[];this.write=Promise.resolve();}
 async init(){await Promise.all([fs.mkdir(this.reportsDir,{recursive:true}),fs.mkdir(this.videosDir,{recursive:true})]);try{const saved=JSON.parse(await fs.readFile(this.file,'utf8'));this.projects=saved.projects||[];this.agentConfig=saved.agentConfig||{provider:'codex',configuredAt:null,allowTransfer:false};let upgraded=false;for(const project of this.projects)if(upgradeReviewDescriptions(project))upgraded=true;if(upgraded)await this.save();}catch(e){if(e.code!=='ENOENT')throw e;this.agentConfig={provider:'codex',configuredAt:null,allowTransfer:false};}for(const project of this.projects){if(project.matchingVersion===7||!project.referenceIds?.length||!project.frames?.length)continue;try{await this.suggest(project.id);}catch(e){console.warn(`Не удалось подобрать пары для проекта ${project.id}: ${e.message}`);}}return this;}
 save(){const snapshot=JSON.stringify({version:2,projects:this.projects,agentConfig:this.agentConfig},null,2);this.write=this.write.then(()=>fs.writeFile(this.file+'.tmp',snapshot).then(()=>fs.rename(this.file+'.tmp',this.file)));return this.write;}
 get(id){const p=this.projects.find(x=>x.id===id);if(!p)throw Error('Проект не найден');return p;}
 snapshot(){return {projects:this.projects,agent:this.agentConfig};}
 async configureAgent({provider}){if(!['codex','external'].includes(provider))throw Error('Выберите агента');this.agentConfig={provider,allowTransfer:provider==='codex',configuredAt:stamp()};await this.save();return this.agentConfig;}
 async create(name){name=String(name||'Новый проект').trim().slice(0,100);if(!name)throw Error('Введите название проекта');const p={id:randomUUID(),name,createdAt:stamp(),updatedAt:stamp(),referenceIds:[],captureIds:[],frames:[],video:null,audits:[]};this.projects.unshift(p);await this.save();return p;}
 async deleteProject(id){const index=this.projects.findIndex(p=>p.id===id);if(index<0)throw Error('Проект не найден');const [deleted]=this.projects.splice(index,1);try{await this.save();}catch(error){this.projects.splice(index,0,deleted);throw error;}return {id:deleted.id,name:deleted.name};}
 async addSources(id,{referenceIds=[],captureIds=[],suggest=true}){const p=this.get(id),db=this.db();for(const x of referenceIds){if(!db.references.some(i=>i.id===x))throw Error('Макет не найден');if(!p.referenceIds.includes(x))p.referenceIds.push(x);}for(const x of captureIds){const item=db.captures.find(i=>i.id===x);if(!item)throw Error('Кадр не найден');if(!p.captureIds.includes(x))p.captureIds.push(x);if(!p.frames.some(f=>f.captureId===x))p.frames.push({id:randomUUID(),captureId:x,timecode:item.timecode||'',status:'unmatched',referenceId:null,suggestions:[],findings:[],agentReviewedAt:null});}p.updatedAt=stamp();await this.save();if(suggest&&p.referenceIds.length&&p.frames.length&&(referenceIds.length||captureIds.length))await this.suggest(id);return p;}
 async removeSource(id,{kind,imageId}){
  const p=this.get(id);let affected=false;
  if(kind==='reference'){
   if(!p.referenceIds.includes(imageId))throw Error('Макет не добавлен в этот проект');
   p.referenceIds=p.referenceIds.filter(x=>x!==imageId);
   p.hiddenReferenceIds=(p.hiddenReferenceIds||[]).filter(x=>x!==imageId);
   p.manualFindings=(p.manualFindings||[]).filter(x=>x.targetKind!=='reference'||x.imageId!==imageId);
   p.frames=p.frames.filter(f=>!(f.sharedCapture&&f.referenceId===imageId));
   for(const f of p.frames){
    if(f.referenceId===imageId){clearPair(f);affected=true;}
    f.suggestions=(f.suggestions||[]).filter(x=>x.referenceId!==imageId);
    if(f.status==='suggested'&&!f.suggestions.length)f.status='unmatched';
   }
   if(p.referenceSuggestions)delete p.referenceSuggestions[imageId];
  }else if(kind==='capture'){
   if(!p.captureIds.includes(imageId))throw Error('Скрин не добавлен в этот проект');
   p.captureIds=p.captureIds.filter(x=>x!==imageId);
   p.hiddenCaptureIds=(p.hiddenCaptureIds||[]).filter(x=>x!==imageId);
   p.manualFindings=(p.manualFindings||[]).filter(x=>x.targetKind!=='capture'||x.imageId!==imageId);
   const removed=new Set(p.frames.filter(f=>f.captureId===imageId).map(f=>f.id));
   affected=removed.size>0;
   p.frames=p.frames.filter(f=>!removed.has(f.id));
   if(p.referenceSuggestions)for(const [referenceId,values] of Object.entries(p.referenceSuggestions))p.referenceSuggestions[referenceId]=values.filter(x=>!removed.has(x.frameId));
  }else throw Error('Неизвестный тип источника');
  if(affected)p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return p;
 }
 async setReferenceVisibility(id,{referenceId,hidden}){
  const p=this.get(id);if(!p.referenceIds.includes(referenceId))throw Error('Макет не добавлен в проект');
  const ids=new Set(p.hiddenReferenceIds||[]);if(hidden)ids.add(referenceId);else ids.delete(referenceId);
  p.hiddenReferenceIds=[...ids];p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return p;
 }
 async setCaptureVisibility(id,{captureId,hidden}){
  const p=this.get(id);if(!p.captureIds.includes(captureId))throw Error('Скрин не добавлен в проект');
  const ids=new Set(p.hiddenCaptureIds||[]);if(hidden)ids.add(captureId);else ids.delete(captureId);
  p.hiddenCaptureIds=[...ids];p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return p;
 }
 async setFrame(id,frameId,input){
  const p=this.get(id),f=p.frames.find(x=>x.id===frameId);if(!f)throw Error('Кадр не найден');
  if('referenceId'in input){
   const referenceId=input.referenceId;if(referenceId!==null&&!p.referenceIds.includes(referenceId))throw Error('Этот макет не добавлен в проект');
   if(referenceId)for(const other of p.frames)if(other.id!==f.id&&other.referenceId===referenceId)clearPair(other);
   if(referenceId===null&&f.referenceId)f.rejectedReferenceIds=[...new Set([...(f.rejectedReferenceIds||[]),f.referenceId])];
   if(referenceId)f.rejectedReferenceIds=(f.rejectedReferenceIds||[]).filter(x=>x!==referenceId);
   if(referenceId!==f.referenceId)clearReview(f);
   f.referenceId=referenceId;f.status=referenceId?'confirmed':'unmatched';f.matchedAutomatically=false;f.matchScore=null;
  }
  if('status'in input){if(!['unmatched','suggested','confirmed','skipped'].includes(input.status))throw Error('Недопустимый статус');f.status=input.status;if(input.status==='skipped')clearPair(f,'skipped');}
  if('timecode'in input)f.timecode=String(input.timecode||'').slice(0,20);if('note'in input)f.note=String(input.note||'').slice(0,2000);
  p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return f;
 }
 async replaceFrameImage(id,frameId,{kind,imageId}){
  const p=this.get(id),f=p.frames.find(x=>x.id===frameId),db=this.db();
  if(!f)throw Error('Кадр не найден');
  if(kind==='reference'){
   if(!db.references.some(x=>x.id===imageId))throw Error('Дизайн не найден');
   if(!p.referenceIds.includes(imageId))p.referenceIds.push(imageId);
   for(const other of p.frames)if(other.id!==f.id&&other.referenceId===imageId)clearPair(other);
   clearReview(f);f.referenceId=imageId;f.status='confirmed';f.matchedAutomatically=false;f.matchScore=null;
  }else if(kind==='capture'){
   if(!db.captures.some(x=>x.id===imageId))throw Error('Скрин не найден');
   if(!p.captureIds.includes(imageId))p.captureIds.push(imageId);
   p.hiddenCaptureIds=(p.hiddenCaptureIds||[]).filter(x=>x!==imageId);
   clearReview(f);f.captureId=imageId;f.status=f.referenceId?'confirmed':'unmatched';f.suggestions=[];f.matchedAutomatically=false;f.matchScore=null;
  }else throw Error('Неизвестный тип изображения');
  p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return f;
 }
 async assignCaptureToReference(id,{referenceId,captureId}){
  const p=this.get(id),db=this.db();
  if(!p.referenceIds.includes(referenceId))throw Error('Дизайн не добавлен в проект');
  const capture=db.captures.find(x=>x.id===captureId);if(!capture)throw Error('Скрин не найден');
  const paired=p.frames.find(f=>f.referenceId===referenceId),source=p.frames.find(f=>f.captureId===captureId&&!f.referenceId);
  if(paired?.captureId===captureId)return paired;
  if(!p.captureIds.includes(captureId))p.captureIds.push(captureId);
  p.hiddenCaptureIds=(p.hiddenCaptureIds||[]).filter(x=>x!==captureId);
  let target;
  if(paired){
   if(source&&source.id!==paired.id)p.frames=p.frames.filter(f=>f.id!==source.id);
   target=paired;clearReview(target);target.captureId=captureId;
  }else if(source){target=source;clearReview(target);}
  else{target={id:randomUUID(),captureId,timecode:capture.timecode||'',suggestions:[],findings:[],agentReviewedAt:null};p.frames.push(target);}
  target.referenceId=referenceId;target.status='confirmed';target.matchedAutomatically=false;target.matchScore=null;target.suggestions=[];
  p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return target;
 }
 async replaceReferenceSource(id,{oldReferenceId,newReferenceId}){
  const p=this.get(id),index=p.referenceIds.indexOf(oldReferenceId);
  if(index<0)throw Error('Дизайн не добавлен в проект');
  if(!this.db().references.some(x=>x.id===newReferenceId))throw Error('Новый дизайн не найден');
  if(oldReferenceId===newReferenceId)return p;
  if(p.referenceIds.includes(newReferenceId))p.referenceIds.splice(index,1);else p.referenceIds[index]=newReferenceId;
  const linked=p.frames.find(f=>f.referenceId===oldReferenceId);
  for(const f of p.frames){
   if(f!==linked&&f.referenceId===newReferenceId)clearPair(f);
   f.suggestions=(f.suggestions||[]).filter(x=>x.referenceId!==oldReferenceId);
  }
  if(linked){clearReview(linked);linked.referenceId=newReferenceId;linked.status='confirmed';linked.matchedAutomatically=false;linked.matchScore=null;}
  if(p.referenceSuggestions)delete p.referenceSuggestions[oldReferenceId];
  p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return p;
 }
 async replaceUnpairedCaptureSource(id,{oldCaptureId,newCaptureId}){
  const p=this.get(id),index=p.captureIds.indexOf(oldCaptureId);
  if(index<0)throw Error('Скрин не добавлен в проект');
  if(p.frames.some(f=>f.captureId===oldCaptureId))throw Error('Этот скрин связан с кадром');
  if(!this.db().captures.some(x=>x.id===newCaptureId))throw Error('Новый скрин не найден');
  if(oldCaptureId===newCaptureId)return p;
  if(p.captureIds.includes(newCaptureId))p.captureIds.splice(index,1);else p.captureIds[index]=newCaptureId;
  p.updatedAt=stamp();await this.save();return p;
 }
 async acceptSuggestedPairs(id){
  const p=this.get(id),db=this.db(),references=new Map(db.references.map(x=>[x.id,x])),captures=new Map(db.captures.map(x=>[x.id,x]));
  const usedRefs=new Set(p.frames.filter(f=>f.status==='confirmed'&&f.referenceId).map(f=>f.referenceId));
  const usedFrames=new Set(p.frames.filter(f=>f.referenceId).map(f=>f.id));
  const edges=[];
  for(const referenceId of p.referenceIds){
   if(p.hiddenReferenceIds?.includes(referenceId))continue;
   if(usedRefs.has(referenceId))continue;
   for(const suggestion of p.referenceSuggestions?.[referenceId]||[]){
    const f=p.frames.find(x=>x.id===suggestion.frameId),capture=captures.get(f?.captureId);
    if(!f||!capture||f.status==='skipped'||p.hiddenCaptureIds?.includes(f.captureId)||f.referenceId||f.rejectedReferenceIds?.includes(referenceId))continue;
    if(plausibleCandidate(references.get(referenceId),capture,suggestion))edges.push({referenceId,frameId:f.id,frame:f,score:suggestion.score,confident:true});
   }
  }
  let count=0;
  for(const edge of assignPairs(p.referenceIds,p.frames.map(f=>f.id),edges)){
   if(usedRefs.has(edge.referenceId)||usedFrames.has(edge.frame.id))continue;
   edge.frame.referenceId=edge.referenceId;edge.frame.status='confirmed';edge.frame.matchedAutomatically=true;edge.frame.matchScore=edge.score;
   usedRefs.add(edge.referenceId);usedFrames.add(edge.frame.id);count++;
  }
  if(count){p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();}
  return {count};
 }
 async setFindings(id,frameId,findings){const p=this.get(id),f=p.frames.find(x=>x.id===frameId);if(!f)throw Error('Кадр не найден');if(!Array.isArray(findings)||findings.length>100)throw Error('Слишком много замечаний');f.findings=findings.map(x=>({element:String(x.element||'Элемент').slice(0,160),expected:String(x.expected||'').slice(0,1000),actual:String(x.actual||'').slice(0,1000),difference:String(x.difference||'').slice(0,2000),severity:['high','medium','low'].includes(x.severity)?x.severity:'medium',referenceRect:cleanRect(x.referenceRect),captureRect:cleanRect(x.captureRect)}));p.reviewPreparedAt=null;p.updatedAt=stamp();await this.save();return f;}
 async suggest(id){
  const p=this.get(id),db=this.db(),previousPairs=new Map(p.frames.map(f=>[f.id,f.referenceId])),allRefs=p.referenceIds.map(i=>db.references.find(x=>x.id===i)).filter(Boolean);
  if(!allRefs.length)throw Error('Сначала добавьте макеты');
  p.frames=p.frames.filter(f=>!(f.sharedCapture&&f.matchedAutomatically&&!f.agentReviewedAt));
  const refs=allRefs.filter(r=>!p.hiddenReferenceIds?.includes(r.id));
  const available=p.frames.filter(f=>f.status!=='skipped'&&!p.hiddenCaptureIds?.includes(f.captureId)&&db.captures.some(c=>c.id===f.captureId));
  const locked=available.filter(f=>f.status==='confirmed'&&f.referenceId&&(!f.matchedAutomatically||f.agentReviewedAt));
  const usedRefs=new Set(locked.map(f=>f.referenceId)),usedFrames=new Set(locked.map(f=>f.id));
  for(const f of available)if(f.matchedAutomatically&&!f.agentReviewedAt)clearPair(f);
  const choices=available.filter(f=>!usedFrames.has(f.id)&&!f.sharedCapture),referenceChoices=new Map(refs.map(r=>[r.id,[]])),config=options({allowPartialHeight:true});
  const captures=choices.map(f=>db.captures.find(c=>c.id===f.captureId));
  const paths=[...refs.map(r=>path.join(this.assets,r.filename)),...captures.map(c=>path.join(this.assets,c.filename))];
  const recognized=await recognizeScreens(paths),similarity=textSimilarities(recognized),states=recognized.map((text,index)=>{const item=index<refs.length?refs[index]:captures[index-refs.length];return screenState(text,item.name,item);});
  const similarGroups=await similarDesignGroups(refs,states,this.assets);
  p.similarReferences=Object.fromEntries(similarGroups.flatMap(group=>group.slice(1).map(referenceId=>[referenceId,{referenceId:group[0],count:group.length}])));
  const referencePaths=refs.map(r=>({...r,path:path.join(this.assets,r.filename)})),edges=[];
  for(const [captureIndex,f] of choices.entries()){
   const capture=captures[captureIndex],matches=await rank(referencePaths,{...capture,path:path.join(this.assets,capture.filename)},config,{limit:refs.length});
   const scored=matches.filter(match=>{
    const referenceIndex=refs.findIndex(r=>r.id===match.id),reference=refs[referenceIndex],referenceState=states[referenceIndex],captureState=states[refs.length+captureIndex];
    const genericOrderDesign=referenceState==='orders'&&/^статус заказа$/i.test(String(reference.name||'').trim())&&['order-preparing','order-ready','order-placed','order-completed'].includes(captureState)&&match.visualScore>=75;
    return !f.rejectedReferenceIds?.includes(match.id)&&(screenStatesCompatible(referenceState,captureState)||genericOrderDesign);
   }).map(match=>{
    const referenceIndex=refs.findIndex(r=>r.id===match.id),reference=refs[referenceIndex],textScore=similarity[referenceIndex]?.[refs.length+captureIndex]||0;
    const referenceState=states[referenceIndex],captureState=states[refs.length+captureIndex];
    const score=Math.max(0,Math.min(100,Math.round((match.score+20*textScore+(referenceState&&captureState?4:0))*10)/10));
    const sameName=String(reference.name||'').split(' · ')[0].toLowerCase()===String(capture.name||'').split(' · ')[0].toLowerCase();
    const referenceTokens=matchTokens(reference.name),captureTokens=matchTokens(capture.name);
    const nameAgreement=referenceTokens.some(token=>captureTokens.includes(token));
    const confidence=pairConfidence({score,visualScore:match.visualScore,textScore,source:capture.source,sameName,nameAgreement});
    return {referenceId:match.id,frameId:f.id,captureId:f.captureId,score,visualScore:match.visualScore,textScore:Math.round(textScore*1000)/1000,confident:!!confidence,confidence,message:confidence==='strong'?'Совпадают содержание и структура экрана':confidence==='candidate'?'Предварительная пара по структуре и общему тексту':'Проверьте похожий кадр вручную'};
   }).sort((a,b)=>b.score-a.score);
   f.suggestions=scored.slice(0,3).map(({frameId,captureId,...suggestion})=>suggestion);
   for(const match of scored){referenceChoices.get(match.referenceId)?.push(match);if(!usedRefs.has(match.referenceId))edges.push(match);}
  }
  for(const values of referenceChoices.values())values.sort((a,b)=>b.score-a.score);
  p.referenceSuggestions=Object.fromEntries(allRefs.map(r=>[r.id,(referenceChoices.get(r.id)||[]).slice(0,8)]));
  for(const edge of assignPairs(refs.map(r=>r.id).filter(id=>!usedRefs.has(id)),choices.map(f=>f.id),edges)){
   const f=choices.find(x=>x.id===edge.frameId);if(!f)continue;
   f.referenceId=edge.referenceId;f.status='confirmed';f.matchedAutomatically=true;f.matchScore=edge.score;
   usedRefs.add(edge.referenceId);usedFrames.add(f.id);
  }
  for(const f of choices)if(!usedFrames.has(f.id)){f.referenceId=null;f.status=f.suggestions.length?'suggested':'unmatched';f.matchedAutomatically=false;f.matchScore=f.suggestions[0]?.score??null;}
  for(const group of similarGroups){
   const source=p.frames.filter(f=>f.status==='confirmed'&&group.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId)).sort((left,right)=>Number(!!right.agentReviewedAt||!right.matchedAutomatically)-Number(!!left.agentReviewedAt||!left.matchedAutomatically)||(right.matchScore||0)-(left.matchScore||0))[0];
   if(!source)continue;
   for(const referenceId of group){
    const current=p.frames.find(f=>f.referenceId===referenceId);
    if(current){if(current.captureId===source.captureId||!current.matchedAutomatically||current.agentReviewedAt)continue;clearPair(current);}
    if(p.frames.some(f=>f.captureId===source.captureId&&f.rejectedReferenceIds?.includes(referenceId)))continue;
    p.frames.push({id:randomUUID(),captureId:source.captureId,timecode:source.timecode||'',status:'confirmed',referenceId,suggestions:[],findings:[],agentReviewedAt:null,matchedAutomatically:true,matchScore:source.matchScore,sharedCapture:true});
   }
  }
  if(p.frames.some(f=>previousPairs.get(f.id)!==f.referenceId))p.reviewPreparedAt=null;
  p.matchingVersion=7;p.updatedAt=stamp();await this.save();return p;
 }
 async uploadVideo(id,req,{filename,width}){const p=this.get(id),w=Math.round(Number(width)||393);if(w<240||w>2560)throw Error('Ширина должна быть от 240 до 2560 px');const ext=path.extname(String(filename||'')).toLowerCase();if(!['.mp4','.mov','.webm','.m4v'].includes(ext))throw Error('Поддерживаются MP4, MOV, WebM и M4V');const videoId=randomUUID(),target=path.join(this.videosDir,videoId+ext);let size=0;const handle=await fs.open(target,'w');try{for await(const chunk of req){size+=chunk.length;if(size>250*1024*1024)throw Error('Видео больше 250 МБ');await handle.write(chunk);}if(size<1024)throw Error('Видео пустое');}catch(e){await handle.close();await fs.rm(target,{force:true});throw e;}await handle.close();
  const meta=JSON.parse((await exec('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,duration:format=duration','-of','json',target],{timeout:15000})).stdout);const duration=Number(meta.format?.duration||meta.streams?.[0]?.duration);if(!Number.isFinite(duration)||duration<=0||duration>1800)throw Error('Нужна запись длительностью до 30 минут');
  const step=Math.max(1,Math.ceil(duration/90)),temp=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-frames-'));try{await exec('ffmpeg',['-hide_banner','-loglevel','error','-i',target,'-vf',`fps=1/${step},scale=${w}:-2`,'-q:v','3',path.join(temp,'frame-%04d.jpg')],{timeout:180000});const files=(await fs.readdir(temp)).filter(x=>x.endsWith('.jpg')).sort();if(!files.length)throw Error('Не удалось извлечь кадры');const candidates=[];let previous=null;for(const [index,file] of files.entries()){const source=path.join(temp,file),pixels=await sharp(source).resize(32,32).greyscale().raw().toBuffer();const diff=previous?pixels.reduce((sum,v,i)=>sum+Math.abs(v-previous[i]),0)/pixels.length:255;if(index===0||index===files.length-1||diff>=8)candidates.push({source,seconds:index*step});previous=pixels;}const selected=candidates.length<=80?candidates:candidates.filter((_,i)=>i===0||i===candidates.length-1||i%Math.ceil(candidates.length/80)===0).slice(0,80);const db=this.db(),ids=[];for(const item of selected){const captureId=randomUUID(),assetName=captureId+'.png',dest=path.join(this.assets,assetName);await sharp(item.source).png().toFile(dest);const info=await sharp(dest).metadata();db.captures.push({id:captureId,name:`${path.basename(filename)} · ${timecode(item.seconds)}`,filename:assetName,source:'video',width:info.width,height:info.height,timecode:timecode(item.seconds),videoId});ids.push(captureId);}await this.saveDb();await this.addSources(id,{captureIds:ids});p.video={id:videoId,name:path.basename(filename).slice(0,180),duration,width:meta.streams?.[0]?.width,height:meta.streams?.[0]?.height,captureWidth:w,sampleStep:step,extracted:ids.length};p.updatedAt=stamp();await this.save();return {project:p,count:ids.length};}finally{await fs.rm(temp,{recursive:true,force:true});}}
 async searchUrl(id,{referenceId,excludeCaptureId=null,url,password='',query='',config={},onProgress=()=>{},signal}={}){
  const p=this.get(id),db=this.db(),design=db.references.find(x=>x.id===referenceId);
  if(!design||!p.referenceIds.includes(referenceId))throw Error('Выберите макет из проекта');
  if(!url)throw Error('Вставьте ссылку на реализацию');
  const designPath=path.join(this.assets,design.filename),designText=(await recognizeScreens([designPath]))[0];
  const targetNames=[design.name,String(query||'').slice(0,80),...designText.split(/\n/).map(x=>x.trim()).filter(x=>x.length>=4&&x.length<=80&&!/^\d+$/.test(x)).slice(0,12)].filter(Boolean);
  const existingHashes=new Set(),existingScreens=[];
  for(const captureId of p.captureIds){const item=db.captures.find(x=>x.id===captureId);if(!item)continue;const file=path.join(this.assets,item.filename);if(item.source==='url')existingScreens.push({item,path:file});try{existingHashes.add(createHash('sha256').update(await fs.readFile(file)).digest('hex'));}catch{}}
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-url-search-'));
  try{
   const captureConfig={...options({...config,allowCart:true}),maxStates:36,deepSearch:true};
   onProgress(`Ищем не посещённые состояния для «${design.name}»…`);
   const visitedPaths=p.captureIds.map(captureId=>db.captures.find(x=>x.id===captureId)?.replayActions).filter(Array.isArray);
   const result=await crawl({url,password,query:String(query||design.name).slice(0,80),targetNames,existingHashes,existingScreens,visitedPaths,config:captureConfig,dir:temp,signal,onProgress,onItem:async()=>onProgress('Просматриваем новые состояния источника…')});
   if(signal?.aborted||result.stopped)return {candidates:[],captureIds:[],scanned:result.items.length,stopped:true};
   const saved=p.captureIds.map(captureId=>db.captures.find(x=>x.id===captureId)).filter(item=>item&&item.id!==excludeCaptureId&&!p.hiddenCaptureIds?.includes(item.id)&&!p.frames.some(frame=>frame.captureId===item.id&&frame.referenceId&&frame.referenceId!==referenceId)).map(item=>({item,path:path.join(this.assets,item.filename),existing:true}));
   const pool=[...saved,...result.items.map(item=>({item,path:path.join(temp,item.filename),existing:false}))];
   if(!pool.length)return {candidates:[],captureIds:[],scanned:0,attempts:result.attempts};
   onProgress(`Оцениваем ${pool.length} экранов по макету…`);
   const files=[designPath,...pool.map(entry=>entry.path)],recognized=await recognizeScreens(files),similarity=textSimilarities(recognized),referenceState=screenState(recognized[0],design.name,design),source={...design,path:designPath},ranked=[];
   for(const [index,entry] of pool.entries()){
    if(signal?.aborted)return {candidates:[],captureIds:[],scanned:index,stopped:true};
    const match=(await rank([source],{...entry.item,path:entry.path},options({allowPartialHeight:true}),{limit:1}))[0];
    const textScore=similarity[0]?.[index+1]||0,captureState=screenState(recognized[index+1],entry.item.name,entry.item),score=Math.min(100,Math.round((match.score+20*textScore+(referenceState&&referenceState===captureState?4:0))*10)/10);
    if(suitableSourceCandidate({score,visualScore:match.visualScore,textScore,referenceState,captureState}))ranked.push({...entry,score,visualScore:match.visualScore,textScore});
   }
   ranked.sort((a,b)=>b.score-a.score);const selected=ranked.slice(0,6);
   for(const candidate of selected.filter(x=>!x.existing)){await fs.copyFile(candidate.path,path.join(this.assets,candidate.item.filename));db.captures.push(candidate.item);}
   if(selected.some(x=>!x.existing))await this.saveDb();
   return {candidates:selected.map(({item,score})=>({id:item.id,score,image:'/assets/'+item.filename,name:item.name})),captureIds:selected.map(x=>x.item.id),scanned:result.items.length,attempts:result.attempts};
  }finally{await fs.rm(temp,{recursive:true,force:true});}
 }
 async searchVideo(id,{referenceId,onProgress=()=>{},signal}={}){
  const p=this.get(id),design=this.db().references.find(x=>x.id===referenceId);
  if(!design||!p.referenceIds.includes(referenceId))throw Error('Выберите макет из проекта');
  if(!p.video)throw Error('В проекте нет исходного видео');
  const videoFile=(await fs.readdir(this.videosDir)).find(x=>x.startsWith(p.video.id+'.'));
  if(!videoFile)throw Error('Исходное видео не найдено');
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-source-search-'));
  try{
   onProgress('Просматриваем исходное видео…');
   await exec('ffmpeg',['-hide_banner','-loglevel','error','-i',path.join(this.videosDir,videoFile),'-vf',`fps=1,scale=${p.video.captureWidth||393}:-2`,'-q:v','4',path.join(temp,'frame-%04d.jpg')],{timeout:180000,signal});
   const files=(await fs.readdir(temp)).filter(x=>/^frame-\d+\.jpg$/.test(x)).sort();
   if(!files.length)throw Error('В видео не удалось найти кадры');
   const source={...design,path:path.join(this.assets,design.filename)},config=options({allowPartialHeight:true}),scored=[];
   for(const [index,file] of files.entries()){
    if(signal?.aborted)return {candidates:[],scanned:index,stopped:true};
    const match=(await rank([source],{path:path.join(temp,file)},config,{limit:1}))[0];
    scored.push({seconds:Number(file.match(/\d+/)[0])-1,score:match.score,visualScore:match.visualScore,file});
    if(index%20===19)onProgress(`Просмотрено ${index+1} из ${files.length} секунд видео…`);
   }
   scored.sort((a,b)=>b.score-a.score);
   const picked=[];
   for(const item of scored){if(picked.every(other=>Math.abs(other.seconds-item.seconds)>=3))picked.push(item);if(picked.length===20)break;}
   const samplePaths=[source.path,...picked.map(item=>path.join(temp,item.file))],recognized=await recognizeScreens(samplePaths),similarity=textSimilarities(recognized),referenceState=screenState(recognized[0],design.name);
   const suitable=picked.map((item,index)=>{const textScore=similarity[0]?.[index+1]||0,captureState=screenState(recognized[index+1]);const score=Math.min(100,Math.round((item.score+20*textScore+(referenceState&&referenceState===captureState?4:0))*10)/10);return {...item,score,suitable:suitableSourceCandidate({score,visualScore:item.visualScore,textScore,referenceState,captureState,allowVisualOnly:true})};}).filter(item=>item.suitable).sort((a,b)=>b.score-a.score).slice(0,8);
   const candidates=await Promise.all(suitable.map(async item=>({seconds:item.seconds,score:item.score,image:'data:image/jpeg;base64,'+(await sharp(path.join(temp,item.file)).resize({width:160}).jpeg({quality:70}).toBuffer()).toString('base64')})));
   return {candidates,scanned:files.length};
  }finally{await fs.rm(temp,{recursive:true,force:true});}
 }
 async frameAt(id,seconds,{attach=true}={}){const p=this.get(id);if(!p.video)throw Error('Сначала загрузите видео');const t=Number(seconds);if(!Number.isFinite(t)||t<0||t>p.video.duration)throw Error('Укажите время внутри видео');const videoFile=(await fs.readdir(this.videosDir)).find(x=>x.startsWith(p.video.id+'.'));if(!videoFile)throw Error('Исходное видео не найдено');const captureId=randomUUID(),filename=captureId+'.png',dest=path.join(this.assets,filename),temp=path.join(os.tmpdir(),`sverka-${captureId}.png`);try{await exec('ffmpeg',['-hide_banner','-loglevel','error','-ss',String(t),'-i',path.join(this.videosDir,videoFile),'-frames:v','1','-vf',`scale=${p.video.captureWidth||393}:-2`,temp],{timeout:30000});await sharp(temp).png().toFile(dest);}finally{await fs.rm(temp,{force:true});}const info=await sharp(dest).metadata(),item={id:captureId,name:`${p.video.name} · ${timecode(t)}`,filename,source:'video',width:info.width,height:info.height,timecode:timecode(t),videoId:p.video.id};this.db().captures.push(item);await this.saveDb();if(attach)await this.addSources(id,{captureIds:[captureId]});return item;}
 async audit(id){if(!this.agentConfig?.configuredAt)throw Error('Сначала подключите агента');const p=this.get(id),confirmed=p.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId));if(!confirmed.length)throw Error('Подтвердите хотя бы одну пару');const pending=confirmed.filter(f=>!f.agentReviewedAt);if(pending.length)throw Error(`Агент ещё не проверил ${pending.length} подтверждённых пар.`);const reportId=randomUUID(),html=await this.buildReport(p,reportId);await fs.writeFile(path.join(this.reportsDir,reportId+'.html'),html);p.audits.unshift({id:reportId,createdAt:stamp(),pairs:confirmed.length,frames:p.frames.length,mode:'agent'});p.updatedAt=stamp();await this.save();return p.audits[0];}
 async prepareReview(id,{force=false,partial=false}={}){const p=this.get(id),confirmed=p.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId));if(!confirmed.length)throw Error('Подтвердите хотя бы одну пару');if(!partial&&confirmed.some(f=>!f.agentReviewedAt))throw Error('Сначала проверьте все подтверждённые пары агентом');if(p.reviewPreparedAt&&!force)return p.reviewItems||[];const proposed=await collectReviewItems(p,this.db(),this.assets);p.reviewItems=mergeReviewItems(p.reviewItems||[],proposed);p.reviewPreparedAt=stamp();p.updatedAt=stamp();await this.save();return p.reviewItems;}
 async prepareReviewFrame(id,frameId){const p=this.get(id),frame=p.frames.find(f=>f.id===frameId);if(!frame||frame.status!=='confirmed'||!frame.referenceId||!frame.agentReviewedAt||p.hiddenReferenceIds?.includes(frame.referenceId)||p.hiddenCaptureIds?.includes(frame.captureId))return [];
  const proposed=await collectReviewItems({...p,frames:[frame]},this.db(),this.assets),previous=(p.reviewItems||[]).filter(x=>x.frameId===frameId),other=(p.reviewItems||[]).filter(x=>x.frameId!==frameId),current=mergeReviewItems(previous,proposed);
  p.reviewItems=[...other,...current];p.reviewPreparedAt=stamp();p.updatedAt=stamp();await this.save();return current;
 }
 async addManualFinding(id,{targetKind,imageId,title,description}){const p=this.get(id),ids=targetKind==='reference'?p.referenceIds:targetKind==='capture'?p.captureIds:null;if(!ids?.includes(imageId))throw Error('Экран не найден в проекте');if(targetKind==='reference'&&p.hiddenReferenceIds?.includes(imageId)||targetKind==='capture'&&p.hiddenCaptureIds?.includes(imageId))throw Error('Сначала верните скрытый экран');title=String(title||'').trim().slice(0,160);description=String(description||'').trim().slice(0,2000);if(!title||!description)throw Error('Заполните название и описание замечания');const item={id:randomUUID(),source:'manual',targetKind,imageId,title,description,status:'pending',category:'layout',referenceRect:null,captureRect:null,createdAt:stamp()};(p.manualFindings??=[]).push(item);p.updatedAt=stamp();await this.save();return item;}
 async updateReviewItem(id,itemId,input){const p=this.get(id),item=p.reviewItems?.find(x=>x.id===itemId)||p.manualFindings?.find(x=>x.id===itemId);if(!item)throw Error('Различие не найдено');if('title'in input){const title=String(input.title||'').trim().slice(0,160);if(!title)throw Error('Назовите элемент');item.title=title;}if('description'in input){const description=String(input.description||'').trim().slice(0,2000);if(!description)throw Error('Опишите различие');item.description=description;}if('status'in input){if(!['pending','confirmed','removed'].includes(input.status))throw Error('Недопустимый статус комментария');item.status=input.status;}item.updatedAt=stamp();p.updatedAt=stamp();await this.save();return item;}
 async finalize(id){const p=this.get(id);if(!p.reviewPreparedAt&&!p.manualFindings?.length)throw Error('Сначала добавьте замечание или запустите аудит');const activeGenerated=p.reviewPreparedAt?(p.reviewItems||[]).filter(x=>{const f=p.frames.find(f=>f.id===x.frameId);return f&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId);}):[];const activeManual=(p.manualFindings||[]).filter(x=>x.targetKind==='reference'?!p.hiddenReferenceIds?.includes(x.imageId)&&p.referenceIds.includes(x.imageId):!p.hiddenCaptureIds?.includes(x.imageId)&&p.captureIds.includes(x.imageId));if([...activeGenerated,...activeManual].some(x=>x.status==='pending'))throw Error('Проверьте все различия: подтвердите или удалите комментарии');const included=reviewedReportFrames(p),manual=reviewedManualScreens(p),reportId=randomUUID(),html=await this.buildReport(p,reportId);await fs.writeFile(path.join(this.reportsDir,reportId+'.html'),html);const audit={id:reportId,createdAt:stamp(),pairs:included.length,frames:included.length+manual.length,comments:included.reduce((sum,x)=>sum+x.comments.length,0)+manual.reduce((sum,x)=>sum+x.comments.length,0),mode:'final'};p.audits.unshift(audit);p.updatedAt=stamp();await this.save();return audit;}
 async buildReport(p,reportId){return buildStudioReport({project:p,db:this.db(),assets:this.assets,reportId});}
 agentBundle(id){const p=this.get(id),db=this.db();return {schema:'sverka-agent-v2',projectId:p.id,projectName:p.name,instructions:'Сопоставьте подтверждённые пары. В findings укажите ошибки оформления, расположения и размеров. Замены текста или фото при неизменной геометрии внесите в dataDifferences как не значимые для оформления, но видимые различия. Если геометрия изменившихся данных тоже отличается, добавьте finding. В повторяющихся сетках сравните подпись каждой позиции отдельно: изменившиеся названия внесите по одному в dataDifferences, общее отличие оформления подписей — в finding. Для каждого пункта укажите области на макете и реализации в пикселях; если не удаётся определить, поставьте null. Не выводите точные CSS свойства по растру.',frames:p.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId)).map(f=>{const cap=db.captures.find(x=>x.id===f.captureId),ref=db.references.find(x=>x.id===f.referenceId);return {frameId:f.id,timecode:f.timecode,status:f.status,capture:cap?{name:cap.name,path:path.join(this.assets,cap.filename),width:cap.width,height:cap.height}:null,reference:ref?{name:ref.name,path:path.join(this.assets,ref.filename),width:ref.width,height:ref.height,source:ref.source||'upload',designUrl:ref.link||null}:null};}),resultSchema:{frames:[{frameId:'UUID',conclusion:'issues|none|uncertain',summary:'Краткая оценка и ограничения',findings:[{element:'Название элемента',expected:'Макет: размер и положение',actual:'Реализация: размер и положение',difference:'Конкретное отличие',severity:'high|medium|low',referenceRect:{x:0,y:0,width:0,height:0},captureRect:{x:0,y:0,width:0,height:0}}],dataDifferences:[{kind:'image|text',element:'Фото или текст',expected:'Данные макета',actual:'Данные реализации',referenceRect:{x:0,y:0,width:0,height:0},captureRect:{x:0,y:0,width:0,height:0}}]}]}};}
 async runCodex(id,progress=()=>{},{frameIds=null,signal=null,onPair=null,mode='detailed',force=false}={}){
  if(!['quick','detailed'].includes(mode))throw Error('Неизвестный режим аудита');
  if(this.agentConfig?.provider!=='codex'||!this.agentConfig.allowTransfer)throw Error('Сначала подключите Codex в настройке агента');
  const p=this.get(id),pairs=p.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId)&&(!frameIds||frameIds.includes(f.id))),db=this.db();
  if(!pairs.length)throw Error('Сначала подтвердите пары');
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-codex-'));
  const rectSchema={type:['object','null'],additionalProperties:false,properties:{x:{type:'number'},y:{type:'number'},width:{type:'number'},height:{type:'number'}},required:['x','y','width','height']};
  const schema={type:'object',additionalProperties:false,properties:{
   conclusion:{type:'string',enum:['issues','none','uncertain']},summary:{type:'string'},
   findings:{type:'array',items:{type:'object',additionalProperties:false,properties:{element:{type:'string'},expected:{type:'string'},actual:{type:'string'},difference:{type:'string'},severity:{type:'string',enum:['high','medium','low']},referenceRect:rectSchema,captureRect:rectSchema},required:['element','expected','actual','difference','severity','referenceRect','captureRect']}},
   dataDifferences:{type:'array',items:{type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:['image','text']},element:{type:'string'},expected:{type:'string'},actual:{type:'string'},referenceRect:rectSchema,captureRect:rectSchema},required:['kind','element','expected','actual','referenceRect','captureRect']}}
  },required:['conclusion','summary','findings','dataDifferences']};
  const schemaFile=path.join(temp,'schema.json');
  await fs.writeFile(schemaFile,JSON.stringify(schema));
  let count=0,analyzed=0,reused=0,next=0,callback=Promise.resolve(),failure=null;
  const runController=new AbortController();
  const abort=()=>runController.abort();
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
  try{
   const worker=async()=>{while(next<pairs.length&&!runController.signal.aborted){
    const i=next++,f=pairs[i];
    const ref=db.references.find(x=>x.id===f.referenceId),cap=db.captures.find(x=>x.id===f.captureId);
    if(!ref||!cap)continue;
    const refPath=path.join(this.assets,ref.filename),capPath=path.join(this.assets,cap.filename);
    const [refBytes,capBytes]=await Promise.all([fs.readFile(refPath),fs.readFile(capPath)]);
    const fingerprint=createHash('sha256').update(JSON.stringify({version:1,mode,ref:{id:ref.id,name:ref.name,width:ref.width,height:ref.height},cap:{id:cap.id,name:cap.name,width:cap.width,height:cap.height}})).update(refBytes).update(capBytes).digest('hex');
    if(!force&&f.agentReviewedAt&&f.auditFingerprint===fingerprint){reused++;count++;progress(`Проверено пар ${count} из ${pairs.length} · без изменений: ${reused}.`);if(onPair)callback=callback.then(()=>onPair(f,{count,total:pairs.length,reused:true}));await callback;continue;}
    progress(`Codex анализирует пару ${i+1} из ${pairs.length} (${mode==='quick'?'быстрый':'детальный'} аудит)…`);
    const output=path.join(temp,'result-'+i+'.json'),boardPath=path.join(temp,'board-'+i+'.png');
    if(mode==='detailed')await fs.writeFile(boardPath,await comparisonBoard(refPath,capPath));
    if(runController.signal.aborted)break;
    const prompt=mode==='quick'
     ?'Быстрый аудит двух изображений: 1 — дизайн «'+ref.name+'» ('+ref.width+'×'+ref.height+' px), 2 — реализация «'+cap.name+'» ('+cap.width+'×'+cap.height+' px). Пара подтверждена. Найди только значимые визуальные отличия: композиция, отсутствующие или лишние блоки, заметные изменения расположения, размеров, цветов и типографики. Не анализируй мелкие сдвиги, отдельные тексты и замены фотографий или иллюстраций при сохранённой геометрии. Не добавляй различия текстового или графического содержимого ни в findings, ни в dataDifferences; dataDifferences всегда пустой массив. Если различается сама геометрия блока с другим содержимым, опиши только изменение геометрии. Координаты дай относительно исходных изображений, если возможно. Верни JSON по схеме.'
     :'Сравни три прикреплённых изображения: 1 — макет «'+ref.name+'» ('+ref.width+'×'+ref.height+' px), 2 — реализация «'+cap.name+'» ('+cap.width+'×'+cap.height+' px), 3 — оба экрана рядом. Общую картинку используй для сопоставления, исходные — для деталей и координат. Пользователь уже подтвердил эту пару, поэтому обязательно проверь видимые элементы. Разный текст, изображения, прокрутка или состояние не отменяют проверку: сравни общие области, а замены содержимого перечисли отдельно как различия данных. Верни uncertain только если изображения технически не читаются или общих видимых элементов совсем нет; объясни, что именно невозможно проверить. В первую очередь проверь расположение и размеры элементов, затем внутренние отступы текста и иконок в кнопках (в том числе сдвиги 2–3 px), типографику, цвета и детали. Сравнивай положение надписи относительно границ самой кнопки, а не только относительно всего экрана. Для сеток карточек, иконок и вариантов проверь подпись каждой ячейки по её позиции: верхний левый, верхний средний и так далее. Разные названия в соответствующих ячейках перечисляй отдельными dataDifferences с конкретными текстами и прямоугольниками; не объединяй все подписи в один пункт. Общее отличие оформления подписей (плашка, цвет, положение относительно иконки) укажи отдельным finding без дублирования одинакового замечания для каждой ячейки. В findings внеси подтверждённые отличия оформления и геометрии. Замена текста или фотографии при неизменном расположении и размере — не значимое различие данных: внеси её в dataDifferences, чтобы она была видна в отчёте. Если вместе с данными изменилась геометрия, добавь отдельный finding. Для каждого пункта укажи referenceRect и captureRect в координатах соответствующего исходного изображения; при невозможности определить область используй null. Не выдумывай точные CSS свойства или название шрифта по растру. Разная высота может объяснять сдвиг нижних элементов. Верни JSON по схеме.';
    const args=['exec',prompt,'--ephemeral','--skip-git-repo-check','--sandbox','read-only','--output-schema',schemaFile,'--output-last-message',output,'--image',refPath,'--image',capPath];
    if(mode==='quick')args.splice(2,0,'-c','model_reasoning_effort="low"');
    else args.push('--image',boardPath);
    try{await execCodex(process.env.SVERKA_CODEX_BIN||'codex',args,{cwd:this.dataDir,timeout:300000,maxBuffer:4*1024*1024,signal:runController.signal});}
    catch(e){if(runController.signal.aborted)break;const error=new Error('Codex не смог проверить пару '+(i+1)+'. Проверьте подключение агента и повторите аудит.');error.safeMessage=error.message;error.cause=e;throw error;}
    if(runController.signal.aborted)break;
    const parsed=JSON.parse(await fs.readFile(output,'utf8'));
    if(!['issues','none','uncertain'].includes(parsed.conclusion)||!Array.isArray(parsed.findings))throw Error('Codex вернул некорректный результат аудита');
    await this.setFindings(id,f.id,parsed.findings);
    f.dataDifferences=mode==='quick'?[]:contentDifferences(parsed.dataDifferences||[]);
    f.reviewConclusion=parsed.findings.length||f.dataDifferences.length?'issues':parsed.conclusion==='issues'?'uncertain':parsed.conclusion;
    f.reviewSummary=String(parsed.summary||'').slice(0,1000);
    f.agentReviewedAt=stamp();f.auditFingerprint=fingerprint;f.auditMode=mode;await this.save();count++;analyzed++;
    if(onPair)callback=callback.then(()=>onPair(f,{count,total:pairs.length,reused:false}));
    await callback;
    progress('Проверено пар '+count+' из '+pairs.length+'.');
   }};
   await Promise.allSettled(Array.from({length:Math.min(2,pairs.length)},()=>worker().catch(error=>{failure??=error;abort();})));
   await callback;
   if(failure)throw failure;
   return {count,analyzed,reused,total:pairs.length,stopped:!!signal?.aborted};
  }finally{signal?.removeEventListener('abort',abort);await fs.rm(temp,{recursive:true,force:true});}
 }
 async importAgent(id,result){if(!Array.isArray(result.frames))throw Error('Ожидается массив frames');const p=this.get(id);for(const item of result.frames){const f=p.frames.find(x=>x.id===item.frameId);if(!f||f.status!=='confirmed'||!f.referenceId||p.hiddenReferenceIds?.includes(f.referenceId)||p.hiddenCaptureIds?.includes(f.captureId))throw Error('Результат агента содержит неизвестную или неподтверждённую пару');await this.setFindings(id,item.frameId,item.findings||[]);f.dataDifferences=contentDifferences(item.dataDifferences||[]);f.reviewConclusion=f.findings.length||f.dataDifferences.length?'issues':item.conclusion==='none'?'none':'uncertain';f.reviewSummary=String(item.summary||'').slice(0,1000);f.agentReviewedAt=stamp();}await this.save();return p;}
 reportPath(id){if(!validId(id))throw Error('Неверный ID отчёта');if(!this.projects.some(p=>p.audits.some(a=>a.id===id&&['agent','final'].includes(a.mode))))throw Error('Отчёт не найден');return path.join(this.reportsDir,id+'.html');}
}
