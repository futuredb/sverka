import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {compareStudioPair} from './studio-visual.mjs';
import {reviewControlText} from './studio-micro.mjs';

const rect=r=>r&&Number.isFinite(r.x)&&Number.isFinite(r.y)&&Number.isFinite(r.width)&&Number.isFinite(r.height)?r:null;
const coord=r=>r?`x ${Math.round(r.x)}, y ${Math.round(r.y)}, ${Math.round(r.width)} × ${Math.round(r.height)} px`:'';
function area(r,w,h){if(!rect(r))return 'на экране';const x=(r.x+r.width/2)/w,y=(r.y+r.height/2)/h;return `${x<.36?'слева':x>.64?'справа':'по центру'} ${y<.36?'вверху':y>.67?'внизу':'в средней части'} экрана`;}
function geometryText(a,b){if(!rect(a)||!rect(b))return '';const parts=[];for(const [key,pos,neg] of [['x','правее','левее'],['y','ниже','выше'],['width','шире','уже'],['height','больше по высоте','меньше по высоте']]){const delta=Math.round(b[key]-a[key]);if(Math.abs(delta)>2)parts.push(`${delta>0?pos:neg} на ${Math.abs(delta)} px`);}return parts.length?'В реализации '+parts.join(', ')+'.':'';}
const cleanEnding=value=>String(value||'').trim().replace(/[.;,\s]+$/,'');
const dataDescription=item=>`В макете — ${cleanEnding(item.expected)||'другие данные'}; в реализации — ${cleanEnding(item.actual)||'другие данные'}.`;
export function concreteReviewDescription(item){const current=String(item.description||'').trim();
 if(item.category==='data'&&(/^(Другой текст|Другое изображение); расположение и размер оцениваются отдельно\.?$/i.test(current)||current===`В макете — ${item.expected}; в реализации — ${item.actual}.`))return dataDescription(item);
 if(item.source==='micro'&&/^В реализации надпись (выше|ниже) на \d+ px относительно границ кнопки\.$/.test(current)){const [,direction,amount]=current.match(/надпись (выше|ниже) на (\d+) px/);return `${current} ${direction==='выше'?'Опустить':'Поднять'} надпись на ${amount} px.`;}
 if(item.category==='layout'&&current.startsWith('В реализации ')&&current.toLowerCase().includes(String(item.actual||'').trim().slice(0,25).toLowerCase())){const stated=String(item.actual||'').match(/на\s+(\d+(?:[–-]\d+)?)\s*px/i)?.[1],fix=current.match(/(Сместить (?:вниз|вверх|вправо|влево) на )\d+ px\.$/);if(stated&&fix)return current.replace(fix[0],`${fix[1]}${stated} px.`);}
 if(item.category==='layout'&&/^(Вертикальное|Горизонтальное) положение(?:\s|$)/i.test(current)){
  const actual=String(item.actual||'').trim();
  if(actual){const axis=current.startsWith('Вертикальное')?'y':'x',a=item.referenceRect,b=item.captureRect,delta=rect(a)&&rect(b)?Math.round(b[axis]-a[axis]):0,stated=actual.match(/на\s+(\d+(?:[–-]\d+)?)\s*px/i)?.[1],amount=stated||Math.abs(delta);const action=Math.abs(delta)>2?` Сместить ${axis==='y'?delta<0?'вниз':'вверх':delta<0?'вправо':'влево'} на ${amount} px.`:'';return `В реализации ${actual.charAt(0).toLowerCase()+actual.slice(1).replace(/\.$/,'')}.${action}`;}
  return geometryText(item.referenceRect,item.captureRect)||current;
 }
 return current;
}
export function upgradeReviewDescriptions(project){let changed=false;for(const item of project.reviewItems||[]){const next=concreteReviewDescription(item);if(next&&next!==item.description){item.description=next;changed=true;}}return changed;}
const evidenceText=value=>String(value||'').toLowerCase().replace(/[\s.;,«»"“”'’]+/g,' ').trim();
const overlap=(a,b)=>{if(!rect(a)||!rect(b))return 0;const width=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)),height=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)),intersection=width*height;return intersection/(a.width*a.height+b.width*b.height-intersection||1);};
export function sameReviewEvidence(old,item){if(old.frameId!==item.frameId||old.category!==item.category||old.source!==item.source)return false;
 if(item.category!=='data'||old.kind!==item.kind)return false;
 if(evidenceText(old.expected)===evidenceText(item.expected)&&evidenceText(old.actual)===evidenceText(item.actual))return true;
 const a=evidenceText(old.title),b=evidenceText(item.title);return !!a&&!!b&&(a.includes(b)||b.includes(a))&&overlap(old.referenceRect,item.referenceRect)>.7&&overlap(old.captureRect,item.captureRect)>.7;
}
function candidate(frameId,source,index,item){const signature=createHash('sha256').update(JSON.stringify(item)).digest('hex').slice(0,16);return {id:randomUUID(),sourceKey:`${frameId}:${source}:${index}:${signature}`,frameId,source,category:source==='data'?'data':'layout',kind:item.kind||null,title:String(item.title||'Отличие'),description:String(item.description||''),expected:String(item.expected||''),actual:String(item.actual||''),referenceRect:rect(item.referenceRect),captureRect:rect(item.captureRect),status:'pending'};}

export async function collectReviewItems(project,db,assets){const items=[];
 for(const frame of project.frames){if(frame.status!=='confirmed'||!frame.referenceId||project.hiddenReferenceIds?.includes(frame.referenceId)||project.hiddenCaptureIds?.includes(frame.captureId)||!frame.agentReviewedAt)continue;
  const ref=db.references.find(x=>x.id===frame.referenceId),cap=db.captures.find(x=>x.id===frame.captureId);if(!ref||!cap)continue;
  for(const [i,x] of (frame.findings||[]).entries()){const item=candidate(frame.id,'agent',i,{title:x.element,description:x.difference,expected:x.expected,actual:x.actual,referenceRect:x.referenceRect,captureRect:x.captureRect});item.description=concreteReviewDescription(item);items.push(item);}
  for(const [i,x] of (frame.dataDifferences||[]).entries()){const item=candidate(frame.id,'data',i,{title:x.element,description:`${x.kind==='text'?'Другой текст':'Другое изображение'}; расположение и размер оцениваются отдельно.`,kind:x.kind,expected:x.expected,actual:x.actual,referenceRect:x.referenceRect,captureRect:x.captureRect});item.description=concreteReviewDescription(item);items.push(item);}
  if(frame.auditMode==='quick')continue;
  if(ref.width===cap.width){const [a,b]=await Promise.all([ref,cap].map(x=>fs.readFile(path.join(assets,x.filename))));const micro=await reviewControlText(a,b);for(const [i,x] of micro.entries()){
   const center={x:x.referenceRect.x+x.referenceRect.width/2,y:x.referenceRect.y+x.referenceRect.height/2};
   const contains=r=>rect(r)&&center.x>=r.x&&center.x<=r.x+r.width&&center.y>=r.y&&center.y<=r.y+r.height;
   if((frame.dataDifferences||[]).some(y=>contains(y.referenceRect)))continue;
   if((frame.findings||[]).some(y=>/текст|надпис|кнопк/i.test(y.difference||'')&&contains(y.referenceRect)))continue;
   const item=candidate(frame.id,'micro',i,{...x,description:x.description.replace(/ Надпись нужно .*$/,'')});item.description=x.description;items.push(item);
  }}
  if(frame.findings?.length)continue;
  const {result}=await compareStudioPair(ref,cap,frame,assets);
  if(result.status!=='compared')continue;
  for(const [i,x] of (result.geometryReview?.issues||[]).entries()){
   if(!/^Геометрия (изображения|контейнера)/.test(x.title))continue;
   const r=x.referenceRect||x.rect,kind=x.title.includes('изображения')?'Изображение':'Блок';
   items.push(candidate(frame.id,'geometry',i,{title:`${kind} ${area(r,ref.width,ref.height)}`,description:geometryText(x.referenceRect,x.rect)||x.message,expected:coord(x.referenceRect),actual:coord(x.rect),referenceRect:x.referenceRect,captureRect:x.rect}));
  }
 }
 return items;
}
