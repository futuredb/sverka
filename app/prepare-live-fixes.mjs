import fs from 'node:fs/promises';import {extractScreens} from './lib/figma.mjs';
const dir=new URL('../pilot/live-review-fixes-2026-11-13/',import.meta.url),old=new URL('../pilot/live-review-2026-11-13/',import.meta.url);
const docs=JSON.parse(await fs.readFile(new URL('figma-structure.json',old),'utf8'));
const properties=JSON.parse(await fs.readFile(new URL('figma-text-properties.json',dir),'utf8')).flatMap(r=>r.texts),byId=new Map(properties.map(t=>[t.id,t]));
const ancestors=new Map(JSON.parse(await fs.readFile(new URL('figma-image-ancestors.json',dir),'utf8')).map(r=>[r.id,r.ancestors]));
for(const row of docs){row.document.children=row.document.children.map(wrapper=>{const n=wrapper.children[0];
 const p=byId.get(n.id);if(p){const lh=p.lineHeight;n.style={...n.style,...p,lineHeightPx:lh?.unit==='PIXELS'?lh.value:lh?.unit==='PERCENT'?n.style.fontSize*lh.value/100:undefined};}
 if(!ancestors.has(n.id))return wrapper;let wrapped=n;for(const a of ancestors.get(n.id)||[]){if(a.id===row.document.id)continue;wrapped={...a,children:[wrapped]};}return wrapped;
 });}
const refs=docs.map(row=>({key:row.key,...extractScreens(row.document)[0]}));await fs.writeFile(new URL('references.json',dir),JSON.stringify(refs,null,2));
console.log(refs.map(r=>({key:r.key,images:r.images.length,radii:r.images.filter(i=>i.cornerRadii).length,texts:r.textBlocks.length})));
