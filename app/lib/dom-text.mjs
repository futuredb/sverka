// Serialized into the capture page; keep this function self-contained.
export function inspectDom({diagnostics=false}={}){
 const box=r=>({x:r.x,y:r.y,width:r.width,height:r.height});
 const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&s.visibility!=='hidden'&&s.display!=='none'&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});};
 // Ignore text obscured by an overlay or clipped by a layout container.
 const painted=(r,owner)=>{
  if(r.width<=0||r.height<=0||r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth)return false;
  for(let e=owner;e&&e!==document.body;e=e.parentElement){const cs=getComputedStyle(e),b=e.getBoundingClientRect();if(/hidden|clip|scroll|auto/.test(cs.overflowY)&& (r.top<b.top-2||r.bottom>b.bottom+2))return false;if(/hidden|clip|scroll|auto/.test(cs.overflowX)&&(r.left<b.left-.5||r.right>b.right+.5))return false;}
  const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!hit&&(owner.contains(hit)||hit.contains(owner));
 };
 const intersect=(a,b)=>{const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);return {x,y,width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-x),height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-y)};};
 const sameBox=(a,b)=>['x','y','width','height'].every(k=>Math.abs(a[k]-b[k])<.5);
 const radii=e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return ['borderTopLeftRadius','borderTopRightRadius','borderBottomRightRadius','borderBottomLeftRadius'].map(k=>{const parts=cs[k].split(/\s+/),length=(s,size)=>s.endsWith('%')?parseFloat(s)*size/100:parseFloat(s);return {x:length(parts[0],r.width),y:length(parts[1]||parts[0],r.height)};});};
 // Hit testing is not paint testing: a transparent click target may cover a photo.
 const imagePainted=(r,owner)=>{
  let clear=0;const occlusions=new Map();
  for(const fx of [.2,.5,.8])for(const fy of [.2,.5,.8]){
   const x=r.x+r.width*fx,y=r.y+r.height*fy;
   const stack=document.elementsFromPoint(x,y);let blocked=false;
   for(const hit of stack){if(hit===owner||owner.contains(hit)||hit.contains(owner))break;
    const cs=getComputedStyle(hit),color=cs.backgroundColor,alpha=color==='transparent'?0:color.startsWith('rgba')?Number(color.match(/[\d.]+/g)?.[3]):1;
    if(Number(cs.opacity)>0&&(alpha>.05||cs.backgroundImage!=='none'||/^(IMG|CANVAS|VIDEO|svg|path|rect)$/.test(hit.tagName))){const control=hit.closest('button,[role="button"]')||hit,obstruction=box(control.getBoundingClientRect());if(obstruction.width*obstruction.height<r.width*r.height*.15){const clipped=intersect(r,obstruction);occlusions.set(control,{...clipped,...(sameBox(clipped,obstruction)?{cornerRadii:radii(control)}:{})});break;}blocked=true;break;}
   }if(!blocked)clear++;
  }return clear===9?{occlusions:[...occlusions.values()]}:null;
 };
 const productRoots=Array.from(document.querySelectorAll('[data-review-product],[data-review-role="product"]'));
 const productMeta=e=>{const root=e.closest('[data-review-product],[data-review-role="product"]');if(!root)return {};const role=e.closest('[data-review-role]')?.getAttribute('data-review-role');return {productId:'dom-product-'+productRoots.indexOf(root),...(['name','price','unit','description','old-price','badge','image'].includes(role)?{productRole:role}:{})};};
 const images=[];
 for(const candidate of document.querySelectorAll('img,svg image,[role="img"],[data-visual-image],div,section')){
  let e=candidate,resourceState;
  if(candidate.tagName==='IMG'){
   resourceState=candidate.complete?(candidate.naturalWidth?'loaded':'error'):'loading';
   // A failed/lazy photo may leave its measurable frame and visible SVG fallback.
   // Require an actual image child; arbitrary grey boxes are never photo masks.
   if(!visible(candidate)&&resourceState!=='loaded'){const p=candidate.parentElement,fallback=p?.querySelector('svg,[role="img"]');if(p&&fallback&&visible(p)&&visible(fallback))e=p;}
  }
  const cs=getComputedStyle(e),kind=e!==candidate?'placeholder':e.tagName==='IMG'?'img':e.tagName==='image'?'svg-image':/url\(/.test(cs.backgroundImage)?'background':e.matches('[role="img"],[data-visual-image]')?'declared-image':null;
  if(!kind||!visible(e)||/logo|логотип|icon|икон/i.test(e.getAttribute('alt')||''))continue;
  const original=box(e.getBoundingClientRect());if(original.width<16||original.height<16)continue;
  const declared=candidate.getAttribute('data-review-image')||candidate.getAttribute('data-review-role');
  const imageRole=['photo','avatar','chart','diagram','icon'].includes(declared)?declared:/(?:^|[\s_-])avatar(?:$|[\s_-])|аватар/i.test(String(candidate.className||'')+' '+(candidate.getAttribute('alt')||''))?'avatar':'unknown';
  let r={...original},corners=radii(e),radiusSource='element',unknown=false;
  for(let parent=e.parentElement;parent&&parent!==document.body;parent=parent.parentElement){const s=getComputedStyle(parent),p=box(parent.getBoundingClientRect());
   if(/hidden|clip|scroll|auto/.test(s.overflowX+s.overflowY)){
    const clip={x:/hidden|clip|scroll|auto/.test(s.overflowX)?p.x:r.x,y:/hidden|clip|scroll|auto/.test(s.overflowY)?p.y:r.y,width:/hidden|clip|scroll|auto/.test(s.overflowX)?p.width:r.width,height:/hidden|clip|scroll|auto/.test(s.overflowY)?p.height:r.height},next=intersect(r,clip),pr=radii(parent);
    if(!sameBox(next,r)){if(sameBox(next,p)){corners=pr;unknown=false;radiusSource='clipping-container';}else unknown=true;}
    else if(sameBox(p,r)){corners=corners.map((v,i)=>({x:Math.max(v.x,pr[i].x),y:Math.max(v.y,pr[i].y)}));radiusSource='clipping-container';}
    r=next;
   }
  }
  const clippedBox=intersect(r,{x:0,y:0,width:innerWidth,height:innerHeight}),clipped=!sameBox(clippedBox,r)||unknown;r=clippedBox;
  if(r.width<16||r.height<16)continue;const paint=imagePainted(r,e);if(!paint)continue;
  if(images.some(i=>sameBox(i,r)))continue;
  images.push({...r,...productMeta(candidate),imageRole,kind,clipped,...(resourceState?{resourceState}:{}),...(paint.occlusions.length?{occlusions:paint.occlusions}:{}),...(!clipped&&!unknown?{cornerRadii:corners,radiusSource}:{})});
 }
 const texts=[],groups=new Map(),walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let node,total=0,limited=false;
 while((node=walk.nextNode())){
  const parent=node.parentElement;if(!parent||!node.textContent.trim()||!visible(parent)||['SCRIPT','STYLE','NOSCRIPT','TEXTAREA'].includes(parent.tagName))continue;
  if(total+node.textContent.length>30000||groups.size>=500){limited=true;break;}total+=node.textContent.length;
  let owner=parent;
  // Merge neutral inline wrappers for line/word analysis, but never inherit a
  // different font or a containing block's geometry for a styled text run.
  const sameTextStyle=(a,b)=>['fontSize','fontFamily','fontWeight','fontStyle','color','lineHeight','letterSpacing','textTransform'].every(k=>a[k]===b[k]);
  while(owner.parentElement&&owner.parentElement!==document.body&&getComputedStyle(owner).display==='inline'&&!owner.hasAttribute('data-review-role')&&!/^(A|BUTTON|LABEL)$/.test(owner.tagName)&&sameTextStyle(getComputedStyle(owner),getComputedStyle(owner.parentElement)))owner=owner.parentElement;
  if(!groups.has(owner))groups.set(owner,{text:'',rects:[],words:[],partial:false});const group=groups.get(owner),range=document.createRange();range.selectNodeContents(node);
  const allRects=[...range.getClientRects()];const rects=allRects.filter(r=>painted(r,owner));group.partial ||= rects.length!==allRects.length;
  if(!rects.length)continue;
  texts.push(...rects.map(box));group.rects.push(...rects.map(box));group.text+=node.textContent;
  for(const token of node.textContent.matchAll(/\S+/gu)){
   range.setStart(node,token.index);range.setEnd(node,token.index+token[0].length);
   for(const r of range.getClientRects())if(painted(r,owner))group.words.push({...box(r),text:token[0]});
  }
 }
 const union=rs=>{const x=Math.min(...rs.map(r=>r.x)),y=Math.min(...rs.map(r=>r.y));return {x,y,width:Math.max(...rs.map(r=>r.x+r.width))-x,height:Math.max(...rs.map(r=>r.y+r.height))-y};};
 const textBlocks=[];
 for(const [owner,group] of groups){
  if(!group.rects.length)continue;
  const rows=[];for(const word of group.words){let row=rows.find(row=>Math.abs(row.y-word.y)<Math.max(3,word.height*.3));if(!row){row={y:word.y,words:[]};rows.push(row);}row.words.push(word);}
  rows.sort((a,b)=>a.y-b.y);
  const lines=rows.map(row=>{row.words.sort((a,b)=>a.x-b.x);return {...union(row.words),text:row.words.map(w=>w.text).join(' ')};});
  // Use visible words only; hidden/clipped parts must not become text defects.
  const cs=getComputedStyle(owner),rgb=cs.color.match(/^rgb\((\d+), (\d+), (\d+)\)$/),style={fontSize:parseFloat(cs.fontSize),fontFamily:cs.fontFamily.split(',')[0].replace(/["']/g,'').trim().toLowerCase(),fontWeight:Number(cs.fontWeight),color:rgb?'#'+rgb.slice(1).map(v=>Number(v).toString(16).padStart(2,'0')).join(''):undefined};
  const bounds=owner.getBoundingClientRect(),left=parseFloat(cs.paddingLeft)+parseFloat(cs.borderLeftWidth),right=parseFloat(cs.paddingRight)+parseFloat(cs.borderRightWidth),top=parseFloat(cs.paddingTop)+parseFloat(cs.borderTopWidth),bottom=parseFloat(cs.paddingBottom)+parseFloat(cs.borderBottomWidth);
  const layoutBox={x:bounds.x+left,y:bounds.y+top,width:Math.max(0,bounds.width-left-right),height:Math.max(0,bounds.height-top-bottom)};
  const glyphBox=union(group.rects),lineHeight=parseFloat(cs.lineHeight),lineBox=Number.isFinite(lineHeight)?union(lines.map(l=>({...l,y:l.y+(l.height-lineHeight)/2,height:lineHeight}))):null;
  const control=!!owner.closest('button,a,[role="button"],[role="tab"]'),pureText=!owner.querySelector('img,svg,button,input');
  const parentStyle=owner.parentElement&&getComputedStyle(owner.parentElement),declaredWidth=owner.computedStyleMap?.().get('width')?.toString();
  const intrinsicWidth=/^(auto|min-content|max-content|fit-content)$/.test(declaredWidth||'auto')&&(/inline/.test(cs.display)||parentStyle?.display.includes('flex')&&parentStyle.flexDirection.startsWith('row')&&Number(cs.flexGrow)===0);
  const textGeometry={source:'dom-lines',lineBox,lineHeight:Number.isFinite(lineHeight)?lineHeight:null,align:cs.textAlign.toUpperCase(),containerKind:control?'control':pureText&&!/inline/.test(cs.display)?'text':'mixed',widthMode:intrinsicWidth?'intrinsic':'available',heightMode:!owner.computedStyleMap?'unknown':owner.computedStyleMap().get('height')?.toString()==='auto'?'content':'fixed',partial:group.partial};
  textBlocks.push({style,textGeometry,...productMeta(owner),...(owner!==document.body?{layoutBox}:{}),id:'dom-'+textBlocks.length,...glyphBox,text:group.partial?lines.map(line=>line.text).join('\n'):group.text.trim(),lines});
 }

 // Form values are not text nodes. Never collect passwords or secret fields.
 const formWarnings=[];
 for(const e of document.querySelectorAll('input,textarea')){
  if(!visible(e)||e.tagName==='INPUT'&&!['text','email','search','tel','url','number'].includes(e.type)||/password|token|secret|otp|one-time-code|cc-number|cc-csc/i.test([e.name,e.id,e.autocomplete].join(' ')))continue;
  const copy=String(e.value||e.placeholder||'');if(!copy.trim())continue;
  const cs=getComputedStyle(e),ps=!e.value?getComputedStyle(e,'::placeholder'):cs,r=box(e.getBoundingClientRect());
  const l=parseFloat(cs.paddingLeft)+parseFloat(cs.borderLeftWidth),right=parseFloat(cs.paddingRight)+parseFloat(cs.borderRightWidth),top=parseFloat(cs.paddingTop)+parseFloat(cs.borderTopWidth),bottom=parseFloat(cs.paddingBottom)+parseFloat(cs.borderBottomWidth),fontSize=parseFloat(cs.fontSize),lineHeight=parseFloat(cs.lineHeight)||fontSize*1.2;
  const ctx=document.createElement('canvas').getContext('2d');ctx.font=`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const available=r.width-l-right,measured=ctx.measureText(copy).width,multi=e.tagName==='TEXTAREA';
  const partial=multi||measured>available||e.scrollLeft>0||e.scrollTop>0;
  const width=Math.min(available,measured),align=cs.textAlign;
  const line={x:r.x+l+(align==='center'?(available-width)/2:align==='right'?available-width:0),y:multi?r.y+top:r.y+(r.height-lineHeight)/2,width,height:multi?Math.min(r.height-top-bottom,lineHeight):lineHeight};
  if(!painted({...line,top:line.y,bottom:line.y+line.height,left:line.x,right:line.x+line.width},e))continue;
  if(partial){formWarnings.push('Текст прокрученного или многострочного поля не сравнен полностью.');continue;}
  const rgb=ps.color.match(/\d+/g),style={fontSize,fontWeight:Number(cs.fontWeight),fontFamily:cs.fontFamily.split(',')[0].replace(/["']/g,'').trim().toLowerCase(),color:rgb?'#'+rgb.slice(0,3).map(v=>Number(v).toString(16).padStart(2,'0')).join(''):undefined};
  texts.push(line);textBlocks.push({...line,style,id:'dom-field-'+textBlocks.length,text:copy,formField:true,lines:[{...line,text:copy}],layoutBox:{x:r.x+l,y:r.y+top,width:available,height:r.height-top-bottom},textGeometry:{source:'dom-lines',lineBox:line,lineHeight,align:align.toUpperCase(),containerKind:'control',widthMode:'available',heightMode:'fixed',partial:false}});
 }
 // Painted frames are separate from glyphs and replaceable image contents.
 const containers=[];
 for(const e of document.querySelectorAll('div,section,article,main,aside,header,footer,button,input,textarea,select,[role="switch"],[role="checkbox"]')){
  if(!visible(e))continue;const cs=getComputedStyle(e),r=box(e.getBoundingClientRect());
  const fill=cs.backgroundColor,borders=['Top','Right','Bottom','Left'].some(side=>parseFloat(cs['border'+side+'Width'])>0&&cs['border'+side+'Style']!=='none');
  if((fill==='rgba(0, 0, 0, 0)'||fill==='transparent')&&!borders)continue;
  if(r.width<12||r.height<12||r.x<0||r.y<0||r.x+r.width>innerWidth||r.y+r.height>innerHeight)continue;
  if(!painted({...r,top:r.y,bottom:r.y+r.height,left:r.x,right:r.x+r.width},e)||images.some(i=>sameBox(i,r))||containers.some(i=>sameBox(i,r)))continue;
  containers.push({...r,cornerRadii:radii(e),kind:/^(BUTTON|INPUT|TEXTAREA|SELECT)$/.test(e.tagName)?'control':'container'});
  if(containers.length>=300){limited=true;break;}
 }
 const imageDiagnostics=diagnostics?Array.from(document.querySelectorAll('img,svg')).filter(e=>e.getBoundingClientRect().width>32&&e.getBoundingClientRect().top<innerHeight).slice(0,30).map(e=>({tag:e.tagName,visible:visible(e),rect:box(e.getBoundingClientRect()),parent:e.parentElement.outerHTML.slice(0,1800)})):undefined;
 const checked=Array.from(document.querySelectorAll('input:checked,[role="radio"][aria-checked="true"],[role="checkbox"][aria-checked="true"],[role="switch"][aria-checked="true"]')).filter(visible);
 const uiState={dialogCount:Array.from(document.querySelectorAll('dialog[open],[role="dialog"],[aria-modal="true"]')).filter(visible).length,checkedCount:checked.length,selectedChoices:checked.map(e=>(e.getAttribute('aria-label')||e.labels?.[0]?.innerText||e.closest('label')?.innerText||'').trim()).filter(Boolean).slice(0,12),expandedCount:Array.from(document.querySelectorAll('[aria-expanded="true"]')).filter(visible).length,selectedTabs:Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"],[aria-current="page"]')).filter(visible).map(e=>(e.getAttribute('aria-label')||e.innerText||'').trim()).filter(Boolean).slice(0,12)};
 return {metadataVersion:7,images,containers,texts,textBlocks,uiState,textCaptureWarnings:[...new Set(formWarnings)],...(imageDiagnostics?{imageDiagnostics}:{}),textCaptureLimited:limited,title:document.title,headings:Array.from(document.querySelectorAll('h1,h2,h3')).filter(visible).map(e=>e.textContent.trim()).slice(0,5)};
}
