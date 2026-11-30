// Offline import: stop the local server before running this script.
// Screenshots and DOM metadata are captured through the connected browser,
// because this computer cannot currently reach the test site from Chromium.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
const root=path.dirname(fileURLToPath(import.meta.url));
const dir=path.join(root,'../pilot/recapture-2026-11-13');
const stateFile=path.join(root,'data/state.json');
try { const r=await fetch('http://127.0.0.1:4173/api/state'); if(r.ok)throw new Error('Stop the server before offline import'); }
catch(e){if(e.message==='Stop the server before offline import')throw e;}
const raw=await fs.readFile(stateFile,'utf8'),state=JSON.parse(raw);
const references=JSON.parse(await fs.readFile(path.join(dir,'figma-text.json'),'utf8'));
const masks=JSON.parse(await fs.readFile(path.join(dir,'figma-masks.json'),'utf8'));
for(const metadata of references){
 const ref=state.references.find(r=>r.nodeId===metadata.nodeId);
 if(!ref||ref.width!==metadata.width||ref.height!==metadata.height)throw new Error('Reference dimensions changed');
 const seen=new Set();
 ref.textBlocks=metadata.textBlocks.filter(b=>{const key=JSON.stringify([b.text,b.x,b.y,b.width,b.height]);if(seen.has(key))return false;seen.add(key);return true;});
 ref.texts=ref.textBlocks.map(({x,y,width,height})=>({x,y,width,height}));
 ref.images=[...new Map(masks.find(m=>m.nodeId===ref.nodeId).images.map(r=>[JSON.stringify(r),r])).values()];
 ref.textMetadataSource='figma-plugin';
 ref.textMetadataAt=new Date().toISOString();
}
const imported=[];
for(const [key,name,height] of [['home','Главная',760],['search','Поиск · начальное состояние',754],['product','Карточка товара',760],['cart','Корзина',760]]){
 const importKey='real-2026-11-13-'+key;if(state.captures.some(c=>c.importKey===importKey))continue;
 const metadata=JSON.parse(await fs.readFile(path.join(dir,key+'.json'),'utf8'));
 const input=path.join(dir,key+'.jpg'),size=await sharp(input).metadata();
 if(size.width!==393||size.height!==height||metadata.width!==393||metadata.height!==height)throw new Error('Screenshot/DOM viewport mismatch: '+key);
 for(const b of [...metadata.images,...metadata.textBlocks])if(![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0)throw new Error('Invalid DOM bounds');
 const id=randomUUID(),filename=id+'.png';await sharp(input).png().toFile(path.join(root,'data/assets',filename));
 const capture={...metadata,id,filename,importKey,name:name+' · реальная 13.11',source:'browser-import',url:'https://crossover-studio.online/'+(key==='home'?'':key==='cart'?'cart':'search'),createdAt:new Date().toISOString(),provenance:{method:'connected-browser',nativeCrawlerSucceeded:false,designTop:52,viewport:{width:393,height},text:'visible DOM leaf elements; line boxes and input placeholders unavailable',referencePair:key==='product'||key==='cart'?'structural candidate; different content/state':'review required'}};
 state.captures.push(capture);imported.push({id,name:capture.name,width:393,height});
}
await fs.writeFile(path.join(dir,'state-before-import.json'),raw,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e;});
await fs.writeFile(stateFile+'.tmp',JSON.stringify(state,null,2));await fs.rename(stateFile+'.tmp',stateFile);
console.log(JSON.stringify({imported},null,2));
