import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export function fileKey(url){const m=String(url).match(/^https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/([A-Za-z0-9]+)(?:\/|$)/);if(!m)throw new Error('Нужна ссылка на Figma Design');return m[1];}
export function extractScreens(document,pageName=''){
  const screens=[];
  function visit(node,page=''){
    if(node.visible===false)return;
    if(node.type==='CANVAS')page=node.name;
    const b=node.absoluteBoundingBox;
    if(node.type==='FRAME'&&b&&b.width>=240&&b.width<=2560&&b.height>=320&&(!pageName||page===pageName)){
      const images=[],containers=[],texts=[],textBlocks=[];
      function intersect(a,c){const x=Math.max(a.x,c.x),y=Math.max(a.y,c.y);return {x,y,width:Math.max(0,Math.min(a.x+a.width,c.x+c.width)-x),height:Math.max(0,Math.min(a.y+a.height,c.y+c.height)-y)};}
      const nodeRadii=n=>Array.isArray(n.rectangleCornerRadii)?n.rectangleCornerRadii:Number.isFinite(n.cornerRadius)?Array(4).fill(n.cornerRadius):['RECTANGLE','FRAME','COMPONENT','INSTANCE'].includes(n.type)?Array(4).fill(0):null;
      const same=(a,c)=>['x','y','width','height'].every(k=>Math.abs(a[k]-c[k])<.05);
      function collect(n,clip=b,ancestors=[],productId=null,productRole=null,imageRole='unknown'){const mediaRole=String(n.name||'').match(/^review:(photo|avatar|chart|diagram|icon)(?:\s|$)/)?.[1];if(mediaRole)imageRole=mediaRole;const role=String(n.name||'').match(/^review:(product|name|price|unit|description|old-price|badge|image)(?:\s|$)/)?.[1];if(role==='product'){productId=n.id;productRole=null;}else if(role)productRole=role;const productMeta=productId?{productId,...(productRole?{productRole}:{})}:{};if(n.visible===false||n.opacity===0)return;const bb=n.absoluteBoundingBox;const nextClip=n.clipsContent&&bb?intersect(clip,bb):clip;if(bb){const bounds=intersect(bb,clip),r={x:bounds.x-b.x,y:bounds.y-b.y,width:bounds.width,height:bounds.height};if(r.width>0&&r.height>0){if(n.type==='TEXT'){texts.push(r);if(typeof n.characters==='string'){const fill=n.fills?.find(f=>f.visible!==false&&f.type==='SOLID'),color=fill&&(fill.opacity??1)===1&&(fill.color.a??1)===1?'#'+[fill.color.r,fill.color.g,fill.color.b].map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join(''):undefined;textBlocks.push({...r,...productMeta,layoutBox:{...r},...(n.style?.textAutoResize?{textGeometry:{source:'figma-frame',autoResize:n.style.textAutoResize,align:n.style.textAlignHorizontal||'LEFT',verticalAlign:n.style.textAlignVertical||'TOP',lineHeight:n.style.lineHeightPx}}:{}),id:n.id,text:n.characters,style:{fontSize:n.style?.fontSize,fontFamily:n.style?.fontFamily?.toLowerCase(),fontWeight:n.style?.fontWeight,color}});}}if(n!==node&&['RECTANGLE','FRAME','COMPONENT','INSTANCE'].includes(n.type)&&same(bounds,bb)&&!n.fills?.some(f=>f.visible!==false&&f.type==='IMAGE')&&(n.fills?.some(f=>f.visible!==false&&f.type==='SOLID'&&(f.opacity??1)>0)||n.strokes?.some(f=>f.visible!==false))){const rr=nodeRadii(n);containers.push({...r,...(rr?{cornerRadii:rr.map(v=>({x:v,y:v}))}:{}),kind:'container'});}if(n.fills?.some(f=>f.visible!==false&&f.type==='IMAGE')){
 let effective={...bb},radii=nodeRadii(n),known=!!radii;
 for(const ancestor of ancestors){const next=intersect(effective,ancestor.absoluteBoundingBox),ar=nodeRadii(ancestor);
  if(same(next,effective)){if(same(effective,ancestor.absoluteBoundingBox)&&ar){radii=(radii||[0,0,0,0]).map((v,i)=>Math.max(v,ar[i]));known=true;}}
  else if(same(next,ancestor.absoluteBoundingBox)&&ar){radii=ar;known=true;}else known=false;
  effective=next;
 }
 if(!same(effective,bounds))known=false;
 const mediaFrame=ancestors.find(a=>{const p=a.absoluteBoundingBox;return p&&p.width>64&&p.height>64&&p.width*p.height<=bounds.width*bounds.height*1.5&&same(intersect(bounds,p),bounds)&&!same(intersect(bb,p),bb)&&same(intersect(p,b),p)&&nodeRadii(a);});
 const frame=mediaFrame?.absoluteBoundingBox,frameRadii=mediaFrame&&nodeRadii(mediaFrame);
 images.push({...r,...productMeta,imageRole,...(frame&&!same(frame,bounds)?{layoutBox:{x:frame.x-b.x,y:frame.y-b.y,width:frame.width,height:frame.height},layoutCornerRadii:frameRadii.map(v=>({x:v,y:v})),geometrySource:'clipping-frame'}:{}),...(known&&radii?.length===4&&radii.every(v=>Number.isFinite(v)&&v>=0)?{cornerRadii:radii.map(v=>({x:v,y:v}))}:{})});
 }}}for(const ch of n.children||[])collect(ch,nextClip,n.clipsContent&&bb?[n,...ancestors]:ancestors,productId,productRole,imageRole);}
      collect(node);const seenText=new Set();for(let i=textBlocks.length-1;i>=0;i--){const t=textBlocks[i],key=JSON.stringify([t.text,t.x,t.y,t.width,t.height,t.style]);if(seenText.has(key)){textBlocks.splice(i,1);}else seenText.add(key);}const seenImages=new Set();for(let i=images.length-1;i>=0;i--){const key=JSON.stringify(images[i]);if(seenImages.has(key))images.splice(i,1);else seenImages.add(key);}screens.push({nodeId:node.id,name:node.name,page,width:Math.round(b.width),height:Math.round(b.height),images,containers,texts,textBlocks});return;
    }
    for(const ch of node.children||[])visit(ch,page);
  }
  visit(document);return screens;
}
export async function importFigma({url,token,accessToken,pageName='',dir,onProgress=()=>{}}){
  const key=fileKey(url),requested=new URL(url).searchParams.get('node-id')?.replace('-',':');if(!requested)throw new Error('Скопируйте ссылку Figma на конкретный фрейм или секцию с node-id');if(!/^\d+:\d+$/.test(requested))throw new Error('Некорректный node-id Figma');if(!token&&!accessToken)throw new Error('Укажите токен Figma с доступом file_content:read');
  async function api(endpoint){
    const request=async force=>fetch('https://api.figma.com/v1/'+endpoint,{headers:accessToken?{Authorization:'Bearer '+await accessToken(force)}:{'X-Figma-Token':token},signal:AbortSignal.timeout(60000)});
    let r=await request(false);if(r.status===401&&accessToken)r=await request(true);
    if(!r.ok)throw new Error(`Figma API: HTTP ${r.status}${r.status===429?' — лимит запросов, повторите позже':''}`);return r.json();
  }
  const file=await api(`files/${key}`);
  function findNode(node,id){if(node.id===id)return node;for(const child of node.children||[]){const found=findNode(child,id);if(found)return found;}return null;}
  const selection=findNode(file.document,requested);
  if(!selection)throw new Error('Указанная страница или фрейм Figma не найдены');
  if(selection.type==='CANVAS'||selection.type==='DOCUMENT')throw new Error('Ссылка ведёт на страницу Figma. Скопируйте ссылку на конкретный фрейм или секцию.');
  if(!['FRAME','SECTION'].includes(selection.type))throw new Error('Ссылка Figma должна вести на фрейм экрана или секцию.');
  const screens=extractScreens(selection);
  if(!screens.length)throw new Error('В выбранной странице не найдены экранные фреймы');
  if(screens.length>150)throw new Error('Найдено более 150 фреймов. Укажите страницу Figma, чтобы сузить импорт.');
  const imported=[],failed=[];
  for(let i=0;i<screens.length;i+=15){const batch=screens.slice(i,i+15);onProgress(`Экспорт макетов: ${i} / ${screens.length}`);
    const renders=await api(`images/${key}?ids=${encodeURIComponent(batch.map(n=>n.nodeId).join(','))}&format=png&scale=1`);
    for(const screen of batch){const imageUrl=renders.images?.[screen.nodeId];if(!imageUrl){failed.push(screen.nodeId);continue;}
      const r=await fetch(imageUrl,{signal:AbortSignal.timeout(60000)});if(!r.ok){failed.push(screen.nodeId);continue;}
      const id=crypto.randomUUID(),filename=id+'.png',buffer=Buffer.from(await r.arrayBuffer());
      await sharp(buffer,{limitInputPixels:30000000}).png().toFile(path.join(dir,filename));
      imported.push({...screen,id,filename,source:'figma',fileKey:key,version:file.version,link:`https://www.figma.com/design/${key}/?node-id=${screen.nodeId.replace(':','-')}`});
    }
  }
  return {items:imported,failed,total:screens.length,version:file.version};
}
