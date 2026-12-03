const normalized=s=>String(s||'').replace(/\s+/g,' ').trim().toLowerCase();
export const rect=b=>({x:b.x,y:b.y,width:b.width,height:b.height});
export function cropped(list,top,width,height){return (list||[]).filter(b=>[b.x,b.y,b.width,b.height].every(Number.isFinite)).map(b=>{const x=Math.max(0,b.x),y=Math.max(0,b.y-top);return {...b,x,y,width:Math.min(width,b.x+b.width)-x,height:Math.min(height,b.y-top+b.height)-y,...(b.cornerRadii&&(x!==b.x||y!==b.y-top||b.x+b.width>width||b.y-top+b.height>height)?{cornerRadii:undefined}:{}),...(b.layoutBox?{layoutBox:cropped([b.layoutBox],top,width,height)[0]}:{}),...(b.occlusions?{occlusions:cropped(b.occlusions,top,width,height)}:{}),...(b.textGeometry?.lineBox?{textGeometry:{...b.textGeometry,lineBox:cropped([b.textGeometry.lineBox],top,width,height)[0]}}:{})};}).filter(b=>b.width>0&&b.height>0);}
const textType=s=>/[₽$€]/.test(s)?'price':/[\p{L}]/u.test(s)?'words':'number';
function cost(a,b,text){
 const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
 if(dx>Math.max(140,a.width,b.width)||dy>Math.max(100,a.height,b.height))return Infinity;
 if(text){const aa=normalized(a.text),bb=normalized(b.text);if(textType(aa)!==textType(bb))return Infinity;const sizeA=a.style?.fontSize,sizeB=b.style?.fontSize;if(sizeA&&sizeB&&Math.max(sizeA,sizeB)/Math.min(sizeA,sizeB)>1.6)return Infinity;
 const wa=new Set(aa.split(' ')),wb=new Set(bb.split(' ')),overlap=[...wa].filter(w=>wb.has(w)).length/Math.max(wa.size,wb.size);
 return .55*(dx/Math.max(100,a.width,b.width)+dy/Math.max(40,a.height,b.height))+.45*(aa===bb?0:1-overlap);
 }
 return (dx+dy)/Math.max(80,a.width+a.height,b.width+b.height)+.35*(Math.abs(a.width-b.width)/Math.max(a.width,b.width)+Math.abs(a.height-b.height)/Math.max(a.height,b.height));
}
// One-to-one and mutual best matches; ambiguity is reported, never silently masked.
export function pairRegions(a,b,{text=false}={}){
 const pairs=[],usedA=new Set(),usedB=new Set();
 if(text)for(let i=0;i<a.length;i++){const value=normalized(a[i].text);if(!value||a.filter(x=>normalized(x.text)===value).length!==1)continue;const candidates=b.map((x,j)=>({x,j})).filter(({x})=>normalized(x.text)===value);if(candidates.length===1&&Math.abs(a[i].y-candidates[0].x.y)<200){const j=candidates[0].j,sa=a[i].style?.fontSize,sb=b[j].style?.fontSize;if(sa&&sb&&Math.max(sa,sb)/Math.min(sa,sb)>1.6)continue;pairs.push({a:a[i],b:b[j],i,j});usedA.add(i);usedB.add(j);}}
 const matrix=a.map((x,i)=>b.map((y,j)=>({i,j,score:usedA.has(i)||usedB.has(j)?Infinity:cost(x,y,text)})));
 const best=list=>{const sorted=list.filter(p=>p.score<(text?.95:1.3)).sort((x,y)=>x.score-y.score);return sorted[0]&&(!sorted[1]||sorted[1].score-sorted[0].score>=.08)?sorted[0]:null;};
 for(let i=0;i<a.length;i++){const match=best(matrix[i]);if(!match)continue;const reverse=best(matrix.map(row=>row[match.j]));if(reverse?.i!==i)continue;usedA.add(i);usedB.add(match.j);pairs.push({a:a[i],b:b[match.j],i,j:match.j});}
 return {pairs,unmatchedA:a.filter((_,i)=>!usedA.has(i)),unmatchedB:b.filter((_,j)=>!usedB.has(j))};
}
export function sharedInterior(a,b,inset=0){const x=Math.max(a.x,b.x)+inset,y=Math.max(a.y,b.y)+inset;return {x,y,width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-inset-x),height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-inset-y)};}
