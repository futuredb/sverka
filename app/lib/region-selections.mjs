export const selectionKey=(ref,cap)=>JSON.stringify([ref.id,cap.id]);
export const revision=item=>JSON.stringify([item.filename,item.width,item.height]);
export function validateSelections(value,item){
 if(!Array.isArray(value)||value.length>100)throw new Error('Допускается до 100 областей на изображение');
 return value.map(r=>{if(!['photo','product'].includes(r.kind))throw new Error('Неизвестный тип области');const q={kind:r.kind};for(const k of ['x','y','width','height']){if(!Number.isFinite(r[k])||r[k]<0)throw new Error('Некорректные координаты области');q[k]=r[k];}if(q.width<4||q.height<4||q.x+q.width>item.width||q.y+q.height>item.height)throw new Error('Область выходит за изображение');return q;});
}
export function currentSelections(saved,ref,cap){return saved&&saved.referenceRevision===revision(ref)&&saved.captureRevision===revision(cap)?saved:null;}
export function applySelections(item,regions=[]){
 const inside=(b,r)=>b.x>=r.x&&b.y>=r.y&&b.x+b.width<=r.x+r.width&&b.y+b.height<=r.y+r.height;
 const result=structuredClone(item);
 result.confirmedProducts=regions.filter(r=>r.kind==='product');
 for(const r of regions.filter(r=>r.kind==='photo')){
  result.images??=[];
  const matches=result.images.filter(i=>inside(i,r));
  if(matches.length)for(const i of matches){if(!['chart','diagram','icon'].includes(i.imageRole))i.imageRole='photo';}
  else result.images.push({...r,imageRole:'photo',manual:true});
 }
 return result;
}
