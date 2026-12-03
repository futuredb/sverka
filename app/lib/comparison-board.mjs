import sharp from 'sharp';

// A shared visual input lets the reviewer compare both sides in one view.
// The original images are also supplied for reading small details and coordinates.
export async function comparisonBoard(design,capture){
 const inputs=await Promise.all([design,capture].map(async source=>{
  const image=sharp(source,{limitInputPixels:40000000});
  const {width,height}=await image.metadata();
  if(!width||!height)throw new Error('Не удалось прочитать изображение для аудита');
  return {source,width,height};
 }));
 const scale=Math.min(1,1000/Math.max(...inputs.map(i=>i.width)),1600/Math.max(...inputs.map(i=>i.height)));
 const panels=await Promise.all(inputs.map(async i=>{
  const width=Math.max(1,Math.round(i.width*scale)),height=Math.max(1,Math.round(i.height*scale));
  return {width,height,buffer:await sharp(i.source).flatten({background:'#ffffff'}).resize(width,height).png().toBuffer()};
 }));
 const gap=20,header=28,width=panels[0].width+panels[1].width+gap,height=Math.max(...panels.map(i=>i.height))+header;
 const labels=Buffer.from(`<svg width="${width}" height="${header}"><rect width="${width}" height="${header}" fill="#e8ebf0"/><text x="8" y="19" font-family="Arial" font-size="14" fill="#202734">DESIGN</text><text x="${panels[0].width+gap+8}" y="19" font-family="Arial" font-size="14" fill="#202734">IMPLEMENTATION</text></svg>`);
 return sharp({create:{width,height,channels:3,background:'#ffffff'}}).composite([
  {input:labels,left:0,top:0},
  {input:panels[0].buffer,left:0,top:header},
  {input:panels[1].buffer,left:panels[0].width+gap,top:header}
 ]).png().toBuffer();
}
