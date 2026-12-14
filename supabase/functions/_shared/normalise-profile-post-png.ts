/** Private upload preparation only. No network, object storage or identity access. */
import { Buffer } from "node:buffer";
import { crc32, inflateSync } from "node:zlib";
// @deno-types="npm:@types/pngjs@6.0.5"
import { PNG } from "npm:pngjs@7.0.0";

const MAX_BYTES=5*1024*1024, MAX_DIMENSION=2048, MAX_PIXELS=2_000_000, MAX_CHUNKS=512;
const SIGNATURE=Buffer.from([137,80,78,71,13,10,26,10]);
const channels:Readonly<Record<number,number>>={0:1,2:3,4:2,6:4};
function invalid():never { throw new Error("Unsupported or invalid PNG."); }

function inspect(input:Uint8Array){
  if(!(input instanceof Uint8Array)||input.byteLength<45||input.byteLength>MAX_BYTES)return invalid();
  const source=Buffer.from(input);
  if(!source.subarray(0,8).equals(SIGNATURE))return invalid();

  const safe:Buffer[]=[SIGNATURE],compressed:Buffer[]=[];
  let offset=8,count=0,width=0,height=0,color=-1,foundData=false,endedData=false,transparency=false,palette=false,finished=false;
  while(offset<source.length){
    if(++count>MAX_CHUNKS||source.length-offset<12)return invalid();
    const length=source.readUInt32BE(offset);
    if(length>source.length-offset-12)return invalid();
    const end=offset+length+12, name=source.toString("latin1",offset+4,offset+8);
    if(!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(name)||
      crc32(source.subarray(offset+4,end-4))!==source.readUInt32BE(end-4))return invalid();
    const payload=source.subarray(offset+8,end-4);
    if(count===1){
      if(name!=="IHDR"||length!==13)return invalid();
      width=payload.readUInt32BE(0);height=payload.readUInt32BE(4);color=payload[9];
      if(width<1||height<1||width>MAX_DIMENSION||height>MAX_DIMENSION||width*height>MAX_PIXELS||
        payload[8]!==8||!Object.hasOwn(channels,color)||payload[10]!==0||payload[11]!==0||payload[12]!==0)return invalid();
      safe.push(source.subarray(offset,end));
    }else if(name==="IDAT"){
      if(endedData||length===0)return invalid();
      foundData=true;compressed.push(payload);safe.push(source.subarray(offset,end));
    }else if(name==="IEND"){
      if(length!==0||!foundData||end!==source.length)return invalid();
      safe.push(source.subarray(offset,end));finished=true;
    }else{
      if(foundData)endedData=true;
      if(name==="tRNS"){
        if(foundData||transparency||!((color===0&&length===2)||(color===2&&length===6)))return invalid();
        for(let i=0;i<length;i+=2)if(payload.readUInt16BE(i)>255)return invalid();
        transparency=true;safe.push(source.subarray(offset,end));
      }else if(name==="PLTE"){
        // Non-indexed images do not use this suggested palette. Only accept it before data.
        if(foundData||palette||color===0||color===4||length<3||length>768||length%3!==0)return invalid();
        palette=true;
      }else if(/^[A-Z]/.test(name)||["acTL","fcTL","fdAT"].includes(name)){
        return invalid();
      } // Omit ancillary metadata before sending to the image decoder.
    }
    offset=end;
  }
  if(!finished)return invalid();
  const packed=Buffer.concat(compressed),stride=width*channels[color]+1,expected=stride*height;
  // Match exactly one zlib stream and its bounded filtered scanlines. The
  // decoder sees only critical chunks and validated alpha; it cannot inflate
  // arbitrary ancillary metadata or switch to an interlaced allocation path.
  const result=inflateSync(packed,{maxOutputLength:expected,info:true}) as unknown as
    {buffer:Buffer;engine:{bytesWritten:number}};
  if(result.buffer.length!==expected||result.engine.bytesWritten!==packed.length)return invalid();
  for(let i=0;i<expected;i+=stride)if(result.buffer[i]>4)return invalid();
  return {width,height,bytes:Buffer.concat(safe)};
}

export async function normaliseProfilePostPng(input:Uint8Array,declaredType:string){
  if(declaredType!=="image/png")return invalid();
  try{
    const approved=inspect(input);
    const decoded=await new Promise<PNG>((resolve,reject)=>{
      new PNG({checkCRC:true}).parse(approved.bytes,(error,image)=>error?reject(error):resolve(image));
    });
    if(approved.width!==decoded.width||approved.height!==decoded.height||
      decoded.data.length!==approved.width*approved.height*4)return invalid();
    // Transparent pixels can carry nonvisible RGB values. Do not retain them.
    for(let i=0;i<decoded.data.length;i+=4){
      if(decoded.data[i+3]===0)decoded.data.fill(0,i,i+3);
    }
    // Rebuild from decoded pixels only; no original chunks, profiles or text.
    const rebuilt=new PNG();
    rebuilt.width=approved.width;rebuilt.height=approved.height;rebuilt.data=decoded.data;
    const encoded=PNG.sync.write(rebuilt,
      {bitDepth:8,colorType:6,inputColorType:6,deflateLevel:3});
    if(encoded.byteLength<1||encoded.byteLength>MAX_BYTES)return invalid();
    return {bytes:new Uint8Array(encoded),mimeType:"image/png" as const,width:approved.width,height:approved.height};
  }catch{return invalid();}
}
