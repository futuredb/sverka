const revision=i=>JSON.stringify([i.filename,i.width,i.height]);
const key=(r,c)=>JSON.stringify([r.id,c.id]);
export function regionEditor({getPair,getSaved,save,onSaved}){
 const dialog=document.createElement('dialog');dialog.className='region-dialog';dialog.setAttribute('aria-label','Фото и товары на выбранных экранах');
 dialog.innerHTML=`<div class="row"><h2>Фото и товары</h2><button type="button" data-fit class="button secondary">Показать целиком</button><button type="button" data-close class="button secondary">Закрыть</button></div><p>Выделите область на макете и соответствующую область на сборке. Для товара обведите карточку целиком: фото, название и цену.</p><label>Считать выделенную область<select data-kind><option value="photo">Фотографией</option><option value="product">Товарной карточкой</option></select></label><p class="small muted">Меняется только выбранная пара экранов. Размеры и отступы продолжают проверяться по доступным данным. Товары требуют текстовых данных Figma и DOM; на обычном PNG текст внутри карточки не распознаётся. Изображения показаны целиком, до обрезки.</p><div class="region-pair"></div><p data-error role="status"></p><div class="row"><span data-count></span><button type="button" data-save class="button primary">Сохранить области</button></div>`;
 document.body.append(dialog);let pair,regions,images,canvases,lists,loading=false;
 const names={reference:'Макет Figma',capture:'Тестовая сборка'};
 const error=msg=>dialog.querySelector('[data-error]').textContent=msg;
 function paint(side,draft){const c=canvases[side],ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(images[side],0,0);[...regions[side],...(draft?[draft]:[])].forEach((r,i)=>{ctx.strokeStyle=r.kind==='photo'?'#007f83':'#7044ce';ctx.fillStyle=r.kind==='photo'?'#00a4aa30':'#7044ce30';ctx.lineWidth=3;ctx.fillRect(r.x,r.y,r.width,r.height);ctx.strokeRect(r.x,r.y,r.width,r.height);ctx.fillStyle=ctx.strokeStyle;ctx.font='bold 16px sans-serif';ctx.fillText(String(i+1),r.x+4,r.y+20);});}
 function render(){for(const side of Object.keys(names)){paint(side);lists[side].replaceChildren();regions[side].forEach((r,i)=>{const b=document.createElement('button');b.type='button';b.className='text-button';b.textContent=`Удалить ${i+1}: ${r.kind==='photo'?'фото':'товар'}`;b.onclick=()=>{regions[side].splice(i,1);render();};lists[side].append(b);});}dialog.querySelector('[data-count]').textContent=`Макет: ${regions.reference.length} · сборка: ${regions.capture.length}`;}
 async function open(){
  pair=getPair();if(!pair.reference||!pair.capture)throw new Error('Сначала выберите макет и снимок');
  const previous=getSaved()[key(pair.reference,pair.capture)],fresh=previous&&previous.referenceRevision===revision(pair.reference)&&previous.captureRevision===revision(pair.capture);
  regions={reference:fresh?structuredClone(previous.reference):[],capture:fresh?structuredClone(previous.capture):[]};images={};canvases={};lists={};dialog.querySelector('.region-pair').replaceChildren();error(previous&&!fresh?'Изображения обновились. Прежние области не применяются — отметьте их заново.':'');
  loading=true;dialog.querySelector('[data-save]').disabled=true;
  for(const side of Object.keys(names)){const panel=document.createElement('section'),title=document.createElement('h3'),scroll=document.createElement('div'),canvas=document.createElement('canvas'),list=document.createElement('div');title.textContent=names[side];scroll.className='region-scroll';scroll.append(canvas);panel.append(title,scroll,list);dialog.querySelector('.region-pair').append(panel);canvases[side]=canvas;lists[side]=list;
   const im=new Image();im.src=pair[side].image;await im.decode();images[side]=im;canvas.width=im.naturalWidth;canvas.height=im.naturalHeight;canvas.setAttribute('aria-label','Выделить область: '+names[side]);
   let start=null,draft=null;const point=e=>{const b=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(canvas.width,(e.clientX-b.left)*canvas.width/b.width)),y:Math.max(0,Math.min(canvas.height,(e.clientY-b.top)*canvas.height/b.height))};};
   canvas.onpointerdown=e=>{if(e.button!==0)return;start=point(e);canvas.setPointerCapture(e.pointerId);};
   canvas.onpointermove=e=>{if(!start)return;const p=point(e);draft={kind:dialog.querySelector('[data-kind]').value,x:Math.min(start.x,p.x),y:Math.min(start.y,p.y),width:Math.abs(start.x-p.x),height:Math.abs(start.y-p.y)};paint(side,draft);};
   canvas.onpointerup=()=>{if(draft?.width>=4&&draft?.height>=4)regions[side].push(draft);start=draft=null;render();};canvas.onpointercancel=()=>{start=draft=null;render();};
  }
  loading=false;render();dialog.querySelector('[data-save]').disabled=false;dialog.showModal();
 }
 dialog.querySelector('[data-fit]').onclick=()=>{const fit=dialog.classList.toggle('fit-regions');dialog.querySelector('[data-fit]').textContent=fit?'Увеличить изображения':'Показать целиком';};
 dialog.querySelector('[data-close]').onclick=()=>dialog.close();
 dialog.querySelector('[data-save]').onclick=async()=>{if(loading)return;const button=dialog.querySelector('[data-save]');button.disabled=true;try{await save({referenceId:pair.reference.id,captureId:pair.capture.id,referenceRevision:revision(pair.reference),captureRevision:revision(pair.capture),...regions});await onSaved(pair,regions);dialog.close();}catch(e){error(e.message);}finally{button.disabled=false;}};
 return {open};
}
