import test from 'node:test';
import assert from 'node:assert/strict';
import {extractScreens} from '../lib/figma.mjs';
test('Figma image masks respect clipping ancestors and invisible layers',()=>{
 const photo={type:'RECTANGLE',absoluteBoundingBox:{x:-22,y:100,width:438,height:585},fills:[{type:'IMAGE'}]};
 const document={type:'DOCUMENT',children:[{type:'FRAME',id:'screen',name:'Screen',absoluteBoundingBox:{x:0,y:0,width:393,height:812},children:[{type:'FRAME',clipsContent:true,absoluteBoundingBox:{x:0,y:140,width:393,height:400},rectangleCornerRadii:[20,20,20,20],children:[photo]},{type:'GROUP',opacity:0,children:[photo]}]}]};
 const [screen]=extractScreens(document);
 assert.deepEqual(screen.images,[{imageRole:'unknown',x:0,y:140,width:393,height:400,cornerRadii:Array.from({length:4},()=>({x:20,y:20}))}]);
});
test('Figma exports independent image corners and preserves unknown legacy shapes',()=>{
 const image={type:'RECTANGLE',absoluteBoundingBox:{x:10,y:30,width:100,height:100},rectangleCornerRadii:[24,12,0,8],fills:[{type:'IMAGE'}]};const [screen]=extractScreens({type:'FRAME',id:'screen',absoluteBoundingBox:{x:0,y:0,width:393,height:812},children:[image,{...image,type:'VECTOR',rectangleCornerRadii:undefined,absoluteBoundingBox:{x:150,y:30,width:100,height:100}}]});assert.deepEqual(screen.images[0].cornerRadii,[{x:24,y:24},{x:12,y:12},{x:0,y:0},{x:8,y:8}]);assert.equal(screen.images[1].cornerRadii,undefined);
});
test('letterboxed cropped photo keeps content mask separate from rounded media frame',async()=>{
 const {reviewGeometry}=await import('../lib/geometry.mjs');const {options}=await import('../lib/compare.mjs');
 const image={type:'RECTANGLE',absoluteBoundingBox:{x:30,y:100,width:333,height:337},fills:[{type:'IMAGE'}]};const [s]=extractScreens({type:'FRAME',id:'screen',absoluteBoundingBox:{x:0,y:0,width:393,height:812},children:[{type:'FRAME',clipsContent:true,rectangleCornerRadii:[16,16,16,16],absoluteBoundingBox:{x:8,y:115,width:377,height:308},children:[image]}]});
 assert.equal(s.images[0].width,333);assert.deepEqual(s.images[0].layoutBox,{x:8,y:115,width:377,height:308});const capture={images:[{...s.images[0].layoutBox,cornerRadii:Array.from({length:4},()=>({x:16,y:16}))}],textBlocks:[]};const g=reviewGeometry(s,capture,options(),{width:393,height:812});assert.equal(g.radiusChecks,1);assert.equal(g.issues.length,0);
});
test('explicit product roles are inherited from named Figma groups',()=>{
 const [s]=extractScreens({type:'FRAME',id:'screen',absoluteBoundingBox:{x:0,y:0,width:393,height:812},children:[{type:'GROUP',id:'item',name:'review:product',children:[{type:'RECTANGLE',name:'review:image',absoluteBoundingBox:{x:10,y:20,width:100,height:90},fills:[{type:'IMAGE'}]},{type:'TEXT',id:'name',name:'review:name',characters:'Notebook',absoluteBoundingBox:{x:140,y:20,width:120,height:20}}]}]});assert.equal(s.images[0].productId,'item');assert.equal(s.textBlocks[0].productRole,'name');assert.equal(s.textBlocks[0].productId,'item');
});
