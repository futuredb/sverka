import sharp from 'sharp';

const light=(data,i)=>Math.round(data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722);
export async function detectDarkButtons(bytes){
 const {data,info}=await sharp(bytes).flatten({background:'#fff'}).removeAlpha().raw().toBuffer({resolveWithObject:true}),{width:w,height:h,channels}=info;
 const dark=new Uint8Array(w*h),seen=new Uint8Array(w*h),queue=new Int32Array(w*h);
 for(let p=0;p<w*h;p++){const i=p*channels,l=light(data,i);if(l<65&&Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])<25)dark[p]=1;}
 const results=[];
 for(let p=0;p<dark.length;p++){
  if(!dark[p]||seen[p])continue;let head=0,tail=1,minX=w,minY=h,maxX=0,maxY=0;queue[0]=p;seen[p]=1;
  while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);for(const n of [x>0?q-1:-1,x<w-1?q+1:-1,y>0?q-w:-1,y<h-1?q+w:-1])if(n>=0&&dark[n]&&!seen[n]){seen[n]=1;queue[tail++]=n;}}
  const width=maxX-minX+1,height=maxY-minY+1,area=width*height;
  if(width<40||height<20||width>w*.9||height>h*.35||width/height<1.5||width/height>6||tail<area*.62||area>h*w*.3)continue;
  const left=Math.ceil(minX+width*.15),right=Math.floor(maxX-width*.15),top=Math.ceil(minY+height*.18),bottom=Math.floor(maxY-height*.18);
  let tx1=w,tx2=0,ty1=h,ty2=0,bright=0;
  for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){const i=(y*w+x)*channels;if(light(data,i)<165)continue;bright++;tx1=Math.min(tx1,x);tx2=Math.max(tx2,x);ty1=Math.min(ty1,y);ty2=Math.max(ty2,y);}
  if(bright<14||tx2-tx1<7||ty2-ty1<2)continue;
  results.push({button:{x:minX,y:minY,width,height},text:{x:tx1,y:ty1,width:tx2-tx1+1,height:ty2-ty1+1},bright,screen:{width:w,height:h}});
 }
 return results;
}
const close=(a,b)=>{const aw=a.button,bw=b.button;return Math.abs(aw.width-bw.width)<=Math.max(6,aw.width*.2)&&Math.abs(aw.height-bw.height)<=Math.max(5,aw.height*.2)&&Math.abs(aw.x-bw.x)<=Math.max(22,aw.width*.35)&&Math.abs(aw.y-bw.y)<=Math.max(80,aw.height*2.5)&&Math.abs(a.text.width-b.text.width)<=Math.max(5,a.text.width*.2)&&Math.abs(a.text.height-b.text.height)<=Math.max(3,a.text.height*.3)&&Math.abs(a.bright-b.bright)<=Math.max(15,a.bright*.25);};
const location=(r,h)=>r.y/h>.62?'в нижней части экрана':r.y/h<.35?'в верхней части экрана':'в средней части экрана';
export async function reviewControlText(referenceBytes,captureBytes){const aa=await detectDarkButtons(referenceBytes),bb=await detectDarkButtons(captureBytes),used=new Set(),findings=[];
 for(const a of aa){const options=bb.map((b,i)=>({b,i,d:Math.abs(a.button.x-b.button.x)+Math.abs(a.button.y-b.button.y)})).filter(x=>!used.has(x.i)&&close(a,x.b)).sort((x,y)=>x.d-y.d),match=options[0];if(!match)continue;used.add(match.i);const b=match.b;
  const dy=Math.round((b.text.y-b.button.y)-(a.text.y-a.button.y)),dx=Math.round((b.text.x-b.button.x)-(a.text.x-a.button.x));
  if(Math.abs(dy)<2&&Math.abs(dx)<2)continue;
  const changes=[];if(Math.abs(dy)>=2)changes.push(`${dy<0?'выше':'ниже'} на ${Math.abs(dy)} px`);if(Math.abs(dx)>=2)changes.push(`${dx<0?'левее':'правее'} на ${Math.abs(dx)} px`);
  const fixes=[];if(Math.abs(dy)>=2)fixes.push(`${dy<0?'опустить':'поднять'} на ${Math.abs(dy)} px`);if(Math.abs(dx)>=2)fixes.push(`${dx<0?'сместить вправо':'сместить влево'} на ${Math.abs(dx)} px`);
  findings.push({title:`Надпись в кнопке ${location(a.button,a.screen.height)}`,description:`В реализации надпись ${changes.join(' и ')} относительно границ кнопки. Надпись нужно ${fixes.join(' и ')}.`,expected:`Отступ текста сверху ${a.text.y-a.button.y} px`,actual:`Отступ текста сверху ${b.text.y-b.button.y} px`,referenceRect:a.text,captureRect:b.text,buttonReferenceRect:a.button,buttonCaptureRect:b.button});
 }
 return findings;
}
