/* Prompted SlimSAM inference in a separate worker. The photo is never uploaded. */
let lib,model,processor;
self.onmessage=async({data:m})=>{try{
 if(!lib){postMessage({type:'status',message:'Loading browser AI runtime (first use requires internet)...'});lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.3');lib.env.allowLocalModels=false;lib.env.useBrowserCache=true;lib.env.backends.onnx.wasm.numThreads=1;}
 if(!model||!processor){const id='Xenova/slimsam-77-uniform';postMessage({type:'status',message:'Downloading pretrained SlimSAM weights...'});processor=await lib.AutoProcessor.from_pretrained(id);model=await lib.SamModel.from_pretrained(id,{device:'wasm',dtype:'q8',progress_callback:p=>{if(p.status==='progress'&&Number.isFinite(p.progress))postMessage({type:'status',message:'Model download '+Math.round(p.progress)+'%'});}});}
 postMessage({type:'status',message:'Segmenting selected metal locally...'});
 const rgba=new Uint8Array(m.rgba),rgb=new Uint8ClampedArray(m.width*m.height*3);for(let i=0,j=0;i<rgba.length;i+=4,j+=3){rgb[j]=rgba[i];rgb[j+1]=rgba[i+1];rgb[j+2]=rgba[i+2];}
 const raw=new lib.RawImage(rgb,m.width,m.height,3);
 const inputs=await processor(raw,{input_points:[[m.point]]});
 const output=await model(inputs), masks=await processor.post_process_masks(output.pred_masks,inputs.original_sizes,inputs.reshaped_input_sizes), tensor=masks[0], scores=output.iou_scores.data;
 let best=0;for(let i=1;i<scores.length;i++)if(scores[i]>scores[best])best=i;
 const h=tensor.dims.at(-2),w=tensor.dims.at(-1),area=w*h;
 if(!area||tensor.data.length<(best+1)*area)throw Error('Unexpected model mask shape.');
 const mask=new Uint8Array(area);for(let i=0;i<area;i++)mask[i]=tensor.data[best*area+i]>0?1:0;
 postMessage({type:'done',mask,width:w,height:h,score:scores[best]},[mask.buffer]);
}catch(e){postMessage({type:'error',message:String(e.message||e)});}};
