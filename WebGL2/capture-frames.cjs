'use strict';
const {randomUUID}=require('node:crypto');

// Snapshot each canvas before advancing its timeline. Allow a second JPEG to
// encode while the first is in transit, and wait for the consumer in frame order.
async function captureFrames(page, {start=0,count,fps,width,height}, write) {
  if (!Number.isInteger(count)||count<1||!Number.isFinite(start)||!(fps>0)||
      !Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1)
    throw new RangeError('Invalid capture range or dimensions');
  const channel='frame_'+randomUUID().replaceAll('-','');
  await page.exposeFunction(channel,async (encoded)=>write(Buffer.from(encoded,'base64')));
  try{
    await page.evaluate(async ({channel,start,count,fps,width,height})=>{
      function encode(canvas){
        return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
          if(!blob)return reject(new Error('JPEG capture failed'));
          const reader=new FileReader();
          reader.onerror=()=>reject(reader.error);
          reader.onload=()=>resolve(reader.result.slice(reader.result.indexOf(',')+1));
          reader.readAsDataURL(blob);
        },'image/jpeg',.96));
      }
      const queue=[];
      async function send(){await window[channel](await queue.shift());}
      for(let f=0;f<count;f++){
        const canvas=window.studio.capture(start+f/fps,width,height);
        queue.push(encode(canvas));
        if(queue.length===2)await send();
      }
      while(queue.length)await send();
    },{channel,start,count,fps,width,height});
  } finally {await page.removeExposedFunction(channel);}
}
module.exports={captureFrames};
