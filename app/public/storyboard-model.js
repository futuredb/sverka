export function storyboardRows(project){
 const frames=project?.frames||[],used=new Set();
 const designs=(project?.referenceIds||[]).map(referenceId=>{
  const pair=frames.find(frame=>frame.status==='confirmed'&&frame.referenceId===referenceId&&!used.has(frame.id));
  if(pair)used.add(pair.id);
  return {kind:'reference',referenceId,frameId:pair?.id||null};
 });
 const extras=frames.filter(frame=>!used.has(frame.id)).map(frame=>({kind:'capture',frameId:frame.id}));
 return {designs,extras};
}
