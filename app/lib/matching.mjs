const stopWords=new Set(['кадр','экран','скрин','снимок','макет','кнопка','изображение','добавить','загрузить','далее','назад','сохранить','отмена','или','если','чтобы','когда','только','можно','будет','есть','это','этом','этот','ваше','ваши','свой','своя','твой','твоя']);

function tokens(text){
 return new Set((String(text||'').toLowerCase().match(/[a-zа-яё]{4,}/g)||[]).filter(word=>!stopWords.has(word)).map(word=>word.slice(0,6)));
}

export function textSimilarities(texts){
 const docs=texts.map(tokens),frequency=new Map();
 for(const doc of docs)for(const token of doc)frequency.set(token,(frequency.get(token)||0)+1);
 const weight=token=>Math.log(1+docs.length/(1+(frequency.get(token)||0)));
 const lengths=docs.map(doc=>Math.sqrt([...doc].reduce((sum,token)=>sum+weight(token)**2,0)));
 return docs.map((left,i)=>docs.map((right,j)=>{
  if(!lengths[i]||!lengths[j])return 0;
  let overlap=0;for(const token of left)if(right.has(token))overlap+=weight(token)**2;
  return overlap/(lengths[i]*lengths[j]);
 }));
}

export function assignPairs(referenceIds,frameIds,edges){
 if(!referenceIds.length||!frameIds.length)return [];
 const width=frameIds.length+referenceIds.length,rows=referenceIds.length;
 const referenceIndex=new Map(referenceIds.map((id,i)=>[id,i])),frameIndex=new Map(frameIds.map((id,i)=>[id,i])),edgeAt=new Map();
 for(const edge of edges){
  if(!edge.confident)continue;
  const i=referenceIndex.get(edge.referenceId),j=frameIndex.get(edge.frameId);
  if(i===undefined||j===undefined)continue;
  const key=i*width+j,old=edgeAt.get(key);
  if(!old||edge.score>old.score)edgeAt.set(key,edge);
 }
 // Extra columns represent an unmatched design, so weak evidence never forces a pair.
 const costs=Array.from({length:rows},(_,i)=>Array.from({length:width},(_,j)=>j>=frameIds.length?100:edgeAt.has(i*width+j)?100-edgeAt.get(i*width+j).score:1e6));
 const u=Array(rows+1).fill(0),v=Array(width+1).fill(0),p=Array(width+1).fill(0),way=Array(width+1).fill(0);
 for(let i=1;i<=rows;i++){
  p[0]=i;let j0=0;const minv=Array(width+1).fill(Infinity),used=Array(width+1).fill(false);
  do{
   used[j0]=true;const i0=p[j0];let delta=Infinity,j1=0;
   for(let j=1;j<=width;j++)if(!used[j]){
    const cur=costs[i0-1][j-1]-u[i0]-v[j];
    if(cur<minv[j]){minv[j]=cur;way[j]=j0;}
    if(minv[j]<delta){delta=minv[j];j1=j;}
   }
   for(let j=0;j<=width;j++)if(used[j]){u[p[j]]+=delta;v[j]-=delta;}else minv[j]-=delta;
   j0=j1;
  }while(p[j0]!==0);
  do{const j1=way[j0];p[j0]=p[j1];j0=j1;}while(j0);
 }
 const selected=[];
 for(let j=1;j<=frameIds.length;j++)if(p[j]){const edge=edgeAt.get((p[j]-1)*width+j-1);if(edge)selected.push(edge);}
 return selected;
}
