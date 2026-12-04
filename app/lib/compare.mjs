import {matchProductContent,productSummary} from './product-content.mjs';
import {interchangeableImage} from './image-policy.mjs';
import {cropped,pairRegions,sharedInterior,reviewGeometry,resolvedRadii} from './geometry.mjs';

// Keep opaque overlay interiors in the pixel check. Rounded transparent corners
// still belong to the interchangeable photo; a 1 px fringe contains antialiasing.
export function opaqueInterior(x,y,b){
 const px=x+.5,py=y+.5;if(px<b.x+1||py<b.y+1||px>b.x+b.width-1||py>b.y+b.height-1)return false;
 const corners=resolvedRadii(b);if(!corners)return true;
 const centers=corners.map((r,i)=>({x:i===0||i===3?b.x+r.x:b.x+b.width-r.x,y:i<2?b.y+r.y:b.y+b.height-r.y,rx:Math.max(0,r.x-1),ry:Math.max(0,r.y-1)}));
 for(let i=0;i<4;i++){const c=centers[i];if((i===0||i===3?px<c.x:px>c.x)&&(i<2?py<c.y:py>c.y)&&c.rx&&c.ry)return ((px-c.x)/c.rx)**2+((py-c.y)/c.ry)**2<=1;}
 return true;
}
import {defaultFontAliases} from './text-settings.mjs';
import sharp from 'sharp';
import {createHash} from 'node:crypto';

export function options(input={}) {
  if(input.browserEngine&&!['chromium','webkit','chrome'].includes(input.browserEngine))throw new Error('Неизвестный движок браузера');
  const number=(key,def,min,max)=>{ const n=Number(input[key]??def); if(!Number.isFinite(n)||n<min||n>max) throw new Error(`Недопустимое значение: ${key}`); return Math.round(n); };
  return { width:number('width',393,240,2560),height:number('height',812,320,2400),
    designTop:number('designTop',0,0,400), designBottom:number('designBottom',0,0,400),
    captureTop:number('captureTop',0,0,400),captureBottom:number('captureBottom',0,0,400),
    tolerance:number('tolerance',24,0,128),maxStates:number('maxStates',8,0,200),orderStatusWaitMs:number('orderStatusWaitMs',90000,0,180000),
    variableProducts:!!input.variableProducts,ignoreImages:!!input.ignoreImages,ignoreText:!!input.ignoreText,checkText:input.checkText!==false,textAllowlist:String(input.textAllowlist||'').slice(0,5000),menuDictionary:!!input.menuDictionary,fontAliases:String(input.fontAliases??defaultFontAliases).slice(0,5000),
    adaptViewport:input.adaptViewport!==false,allowPartialHeight:!!input.allowPartialHeight,separateText:input.separateText!==false,browserEngine:input.browserEngine||'chromium',compatibleHttps:input.compatibleHttps===true,allowCart:!!input.allowCart,allowTestPayment:input.allowTestPayment===true, pageName:String(input.pageName||'').slice(0,200) };
}
function cleanRect(r,w,h,top=0,inset=0){
  const left=Math.max(0,Math.round(r.x+inset)), y=Math.max(0,Math.round(r.y-top+inset));
  const right=Math.min(w,Math.round(r.x+r.width-inset)), bottom=Math.min(h,Math.round(r.y+r.height-top-inset));
  return {left,top:y,width:Math.max(0,right-left),height:Math.max(0,bottom-y)};
}
async function raster(source,top,bottom){
  const meta=await sharp(source).metadata();
  if(!meta.width||!meta.height||meta.width*meta.height>30000000)throw new Error('Слишком большое изображение');
  if(meta.height-top-bottom<40)throw new Error('Обрезка оставляет слишком мало изображения');
  const h=meta.height-top-bottom;
  return {buffer:await sharp(source).flatten({background:'#fff'}).extract({left:0,top,width:meta.width,height:h}).png().toBuffer(),width:meta.width,height:h,originalHeight:meta.height};
}
function regions(changed,w,h){
  const tile=12,tw=Math.ceil(w/tile),th=Math.ceil(h/tile),grid=new Uint8Array(tw*th);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(changed[y*w+x])grid[Math.floor(y/tile)*tw+Math.floor(x/tile)]=1;
  const result=[];
  for(let i=0;i<grid.length;i++){if(!grid[i])continue;const todo=[i];grid[i]=0;let x1=tw,y1=th,x2=0,y2=0,count=0;
    for(let j=0;j<todo.length;j++){const n=todo[j],x=n%tw,y=Math.floor(n/tw);x1=Math.min(x1,x);x2=Math.max(x2,x);y1=Math.min(y1,y);y2=Math.max(y2,y);count++;
      for(const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]])if(nx>=0&&nx<tw&&ny>=0&&ny<th&&grid[ny*tw+nx]){grid[ny*tw+nx]=0;todo.push(ny*tw+nx);}}
    if(count>=2)result.push({x:x1*tile,y:y1*tile,width:Math.min(w,(x2+1)*tile)-x1*tile,height:Math.min(h,(y2+1)*tile)-y1*tile});
  }
  return result.sort((a,b)=>b.width*b.height-a.width*a.height).slice(0,30);
}
export async function compare(design,capture,config,{previewOnly=false}={}){
  const d=await raster(design.path,config.designTop,config.designBottom),c=await raster(capture.path,config.captureTop,config.captureBottom);
  if(d.width!==c.width)return {status:'width-mismatch',designWidth:d.width,captureWidth:c.width,message:'Разная ширина. Точное сравнение отключено; выберите подходящий макет или размер окна.',similarity:null,regions:[]};
  if(d.height!==c.height&&!config.allowPartialHeight)return {status:'height-mismatch',similarity:null,regions:[],designWidth:d.width,designHeight:d.height,captureWidth:c.width,captureHeight:c.height,message:`После обрезки макет ${d.width} × ${d.height}, сборка ${c.width} × ${c.height}. Нужна новая съёмка с высотой окна ${d.height+config.captureTop+config.captureBottom} px. Готовое изображение не может переверстать нижние элементы.`};
  const width=d.width,height=Math.min(d.height,c.height);
  const separatedText=config.separateText!==false&&config.checkText!==false&&[design,capture].every(i=>Array.isArray(i.textBlocks)&&Array.isArray(i.texts));
  const dr=await sharp(d.buffer).extract({left:0,top:0,width,height}).removeAlpha().raw().toBuffer();
  const cr=await sharp(c.buffer).extract({left:0,top:0,width,height}).removeAlpha().raw().toBuffer();
  const mask=new Uint8Array(width*height);const missing=[];
  const maskWarnings=[];
  const product=matchProductContent(design,capture,config,{width,height});
  for(const [enabled,key,inset] of [[config.ignoreImages,'images',3],[config.ignoreText||separatedText,'texts',0]]){
    if(!enabled)continue;
    for(const [item,label] of [[design,'макет'],[capture,'снимок']])if(!Array.isArray(item[key]))missing.push(`${label}: ${key==='images'?'области фотографий':'области текста'}`);
    if(missing.length)continue;
    const aa=cropped(design[key],config.designTop,width,height),bb=cropped(capture[key],config.captureTop,width,height),matched=pairRegions(aa,bb);
    if(matched.unmatchedA.length||matched.unmatchedB.length)maskWarnings.push(`${key==='images'?'Изображения':'Текст'}: часть областей не сопоставлена и не исключена из пиксельной карты.`);
    // Only matched intersections are excluded. Their displaced/resized edges remain visible.
    let retained=0;
    for(const {a,b} of matched.pairs){
      if(key==='images'&&!interchangeableImage(a,b)){retained++;continue;}
      const edge=key==='images'&&[a,b].some(i=>i.imageRole==='avatar')&&resolvedRadii(a)&&resolvedRadii(b)?0:inset;
      const r=cleanRect(sharedInterior(a,b,edge),width,height);for(let y=r.top;y<r.top+r.height;y++)mask.fill(1,y*width+r.left,y*width+r.left+r.width);
    }
    if(retained)maskWarnings.push(`Изображений оставлено в проверке: ${retained}. Графики, схемы и области неизвестного назначения не исключаются; для фотографии задайте роль photo.`);
    // Buttons/badges over a photo are UI, not interchangeable image content.
    if(key==='images')for(const {a,b} of matched.pairs)for(const obstruction of [...(a.occlusions||[]),...(b.occlusions||[])]){const r=cleanRect(obstruction,width,height);for(let y=r.top;y<r.top+r.height;y++)for(let x=r.left;x<r.left+r.width;x++)if(opaqueInterior(x,y,obstruction))mask[y*width+x]=0;}
  }
  // Role-based exceptions mask only known content regions on each side. Their
  // own frames and gaps remain in the independent geometry checks.
  if(product.enabled){
   const fill=r=>{const q=cleanRect(r,width,height);for(let y=q.top;y<q.top+q.height;y++)mask.fill(1,y*width+q.left,y*width+q.left+q.width);};
   for(const g of product.groups)for(const i of [g.imageA,g.imageB]){fill(i);}
   // Restore controls placed on images; product badges remain allowed content.
   for(const g of product.groups)for(const i of [g.imageA,g.imageB])for(const obstruction of i.occlusions||[]){const q=cleanRect(obstruction,width,height);for(let y=q.top;y<q.top+q.height;y++)for(let x=q.left;x<q.left+q.width;x++)if(opaqueInterior(x,y,obstruction))mask[y*width+x]=0;}
   for(const m of [...product.masksA,...product.masksB])fill(m.box);
   maskWarnings.push(...product.warnings);
  }
  if(missing.length)return {status:'masks-required',similarity:null,regions:[],message:'Для исключений нужны маски: '+missing.join('; ')};
  const changed=new Uint8Array(width*height);let total=0,diff=0;const out=Buffer.from(cr);
  for(let i=0;i<mask.length;i++){
    if(mask[i]){for(let j=0;j<3;j++)out[i*3+j]=Math.round(out[i*3+j]*.25+185);continue;}
    total++;const delta=Math.max(...[0,1,2].map(j=>Math.abs(dr[i*3+j]-cr[i*3+j])));
    if(delta>config.tolerance){diff++;changed[i]=1;out[i*3]=232;out[i*3+1]=70;out[i*3+2]=83;}
  }
  const ratio=total/(width*height);
  if(ratio<.05)maskWarnings.push('Для пиксельной оценки осталось менее 5% площади. Процент не рассчитывается; геометрия остаётся доступна.');
  const geometryReview=reviewGeometry(design,capture,config,{width,height});
  const result={analysisVersion:5,productReview:productSummary(product),geometryReview,maskWarnings,status:'compared',pixelStatus:ratio>=.05?'checked':'insufficient-area',similarity:ratio>=.05?Math.round((1-diff/total)*1000)/10:null,changedPixels:diff,comparedPixels:total,excludedPixels:mask.length-total,
    heightComplete:d.height===c.height,coverage:Math.round(height/Math.max(d.height,c.height)*1000)/10,unmaskedArea:Math.round(ratio*1000)/10,width,height,
    textSeparation:separatedText?'structured':config.ignoreText?'manual':'unavailable',regions:regions(changed,width,height),message:'Общий процент соответствия не рассчитывается. Сходство пикселей относится только к площади вне масок; геометрия и текст проверяются отдельно.'};
  if(!previewOnly){const overlay=Buffer.alloc(width*height*4);for(let i=0;i<changed.length;i++)if(changed[i]){overlay[i*4]=232;overlay[i*4+1]=70;overlay[i*4+2]=83;overlay[i*4+3]=180;}result.diffMask=await sharp(overlay,{raw:{width,height,channels:4}}).png().toBuffer();result.diff=await sharp(out,{raw:{width,height,channels:3}}).png().toBuffer();result.designPreview=await sharp(d.buffer).extract({left:0,top:0,width,height}).png().toBuffer();result.capturePreview=await sharp(c.buffer).extract({left:0,top:0,width,height}).png().toBuffer();}
  return result;
}
export async function rank(designs,capture,config,{limit=5}={}){
  const out=[];
  const sample=async item=>{const {data,info}=await sharp(item.path).flatten({background:'#ffffff'}).resize(40,72,{fit:'fill'}).removeAlpha().raw().toBuffer({resolveWithObject:true});return {data,width:info.width,height:info.height};};
  const imageScore=(a,b)=>{let color=0,colorWeight=0,edges=0,edgeCount=0;const w=a.width,h=a.height;for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*3,inkA=1-(a.data[i]+a.data[i+1]+a.data[i+2])/(3*255),inkB=1-(b.data[i]+b.data[i+1]+b.data[i+2])/(3*255),weight=.2+3*Math.max(inkA,inkB);colorWeight+=weight;for(let c=0;c<3;c++)color+=weight*Math.abs(a.data[i+c]-b.data[i+c]);if(x&&y){const left=i-3,up=i-w*3;for(let c=0;c<3;c++){edges+=Math.abs(Math.abs(a.data[i+c]-a.data[left+c])-Math.abs(b.data[i+c]-b.data[left+c]));edges+=Math.abs(Math.abs(a.data[i+c]-a.data[up+c])-Math.abs(b.data[i+c]-b.data[up+c]));edgeCount+=2;}}}const colorScore=100*(1-color/(colorWeight*3*255)),edgeScore=100*(1-edges/(edgeCount*255));return Math.round((.7*colorScore+.3*edgeScore)*10)/10;};
  const captureSample=await sample(capture);
  function geometry(a,b,topA,topB){
    const visible=(rs,top)=>(rs||[]).map(r=>({...r,y:r.y-top})).filter(r=>r.width>30&&r.height>30&&r.y>=-10&&r.y<config.height);
    const aa=visible(a,topA),bb=visible(b,topB);if(!aa.length||!bb.length)return null;
    const nearest=(from,to)=>from.reduce((sum,r)=>sum+Math.min(...to.map(s=>Math.min(1,(Math.abs(r.x-s.x)+Math.abs(r.y-s.y)+Math.abs(r.width-s.width)+Math.abs(r.height-s.height))/(2*config.width)))),0)/from.length;
    return 100*(1-(nearest(aa,bb)+nearest(bb,aa))/2);
  }
  for(const d of designs){
    const designSample=await sample(d),visualScore=imageScore(designSample,captureSample),visualHash=createHash('sha1').update(designSample.data).digest('hex');
    const layoutScore=geometry(d.images,capture.images,config.designTop,config.captureTop);
    const designName=String(d.name||'').toLowerCase(),captureName=String(capture.name||'').toLowerCase(),sameName=!!designName&&!!captureName&&designName.split(' · ')[0]===captureName.split(' · ')[0];
    let score=visualScore;if(layoutScore!==null)score=.8*score+.2*layoutScore;if(sameName)score=.75*score+25;if(designName&&designName===captureName)score=Math.min(100,score+4);score=Math.round(score*10)/10;
    out.push({id:d.id,name:d.name,status:'ranked',score,visualScore,visualHash,pixelSimilarity:null,layoutScore:layoutScore===null?null:Math.round(layoutScore),message:'Оценка структуры и цветов уменьшенных экранов'});
  }
  out.sort((a,b)=>(b.score??-1)-(a.score??-1));
  // Similarity is deliberately not treated as a calibrated probability.
  return out.slice(0,limit);
}
