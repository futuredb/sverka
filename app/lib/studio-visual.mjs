import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {compare} from './compare.mjs';
import {reviewGeometry} from './geometry.mjs';

const rect=r=>r&&['x','y','width','height'].every(k=>Number.isFinite(r[k]))&&r.width>0&&r.height>0?r:null;
const scaled=(r,factor)=>({...r,x:r.x*factor,y:r.y*factor,width:r.width*factor,height:r.height*factor});
const regions=(frame,kind,side,factor=1)=>(frame.dataDifferences||[]).filter(x=>x.kind===kind&&rect(x.referenceRect)&&rect(x.captureRect)).map(x=>({...scaled(x[side],factor),imageRole:kind==='image'?'photo':undefined}));
const settings=frame=>{const complete=kind=>(frame.dataDifferences||[]).some(x=>x.kind===kind&&rect(x.referenceRect)&&rect(x.captureRect));return {designTop:0,designBottom:0,captureTop:0,captureBottom:0,tolerance:24,allowPartialHeight:true,ignoreImages:complete('image'),ignoreText:complete('text'),checkText:false,separateText:false,variableProducts:false};};
function source(item,filename,frame,side,factor=1){return {...item,path:filename,images:regions(frame,'image',side,factor),texts:regions(frame,'text',side,factor),containers:(item.containers||[]).map(x=>scaled(x,factor)),textBlocks:(item.textBlocks||[]).map(x=>scaled(x,factor))};}

export async function compareStudioPair(ref,cap,frame,assets){
 const reference=await fs.readFile(path.join(assets,ref.filename));
 const capture=await fs.readFile(path.join(assets,cap.filename));
 const config=settings(frame);
 if(ref.width===cap.width){
  const design=source(ref,reference,frame,'referenceRect'),implementation=source(cap,capture,frame,'captureRect');
  const result=await compare(design,implementation,config);
  if(result.status==='compared'&&(ref.images?.length||cap.images?.length))result.geometryReview=reviewGeometry({...design,images:ref.images?.length?ref.images:design.images},{...implementation,images:cap.images?.length?cap.images:implementation.images},config,{width:result.width,height:result.height});
  return {result,reference,capture,overlayReference:reference,overlayCapture:capture,attempts:[],note:''};
 }
 const variants=[
  {label:'Реализация приведена к ширине макета',scaleRef:1,scaleCap:ref.width/cap.width,target:'capture'},
  {label:'Макет приведён к ширине реализации',scaleRef:cap.width/ref.width,scaleCap:1,target:'reference'}
 ];
 const attempts=[];
 for(const variant of variants){
  try{
   const resizedReference=variant.target==='reference'?await sharp(reference).resize({width:cap.width}).png().toBuffer():reference;
   const resizedCapture=variant.target==='capture'?await sharp(capture).resize({width:ref.width}).png().toBuffer():capture;
   const design=source(ref,resizedReference,frame,'referenceRect',variant.scaleRef),implementation=source(cap,resizedCapture,frame,'captureRect',variant.scaleCap);
   const result=await compare(design,implementation,config);
   attempts.push({label:variant.label,similarity:result.similarity,coverage:result.coverage||0,result,reference:resizedReference,capture:resizedCapture});
  }catch{attempts.push({label:variant.label,similarity:null,coverage:0,result:{status:'unavailable'}});}
 }
 const best=[...attempts].sort((a,b)=>((b.similarity??-1)*b.coverage)-((a.similarity??-1)*a.coverage))[0];
 const summary=attempts.map(x=>`${x.label.toLowerCase()}: ${x.similarity===null?'оценка недоступна':x.similarity+'% сходства пикселей'}, покрытие по высоте ${x.coverage}%`).join('; ');
 const reliable=best?.result.status==='compared'&&best.similarity>=75&&best.coverage>=75;
 const note=`Проверены оба варианта подгонки по ширине: ${summary}. ${reliable?'Для наложения выбран более близкий вариант; размеры элементов в исходных пикселях здесь не выводятся.':'Надёжного совпадения после подгонки нет; размеры этих экранов не трактуются как ошибка реализации.'}`;
 if(reliable){best.result.geometryReview={issues:[],warnings:['Геометрия после масштабирования не считается точным замером исходного интерфейса.']};return {result:best.result,reference,capture,overlayReference:best.result.designPreview,overlayCapture:best.result.capturePreview,attempts:attempts.map(({label,similarity,coverage})=>({label,similarity,coverage})),note};}
 return {result:{status:'width-unresolved',message:note},reference,capture,overlayReference:reference,overlayCapture:capture,attempts:attempts.map(({label,similarity,coverage})=>({label,similarity,coverage})),note};
}
