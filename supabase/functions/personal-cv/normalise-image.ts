import jpeg from "npm:jpeg-js@0.4.4";

const LIMIT=256*1024;
const SIDE=720;

export function normalisePersonalCvImage(encoded:string):string {
  const bytes=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0));
  if(bytes.length<4||bytes.length>LIMIT||bytes[0]!==255||bytes[1]!==216||
    bytes.at(-2)!==255||bytes.at(-1)!==217)throw new Error("Invalid JPEG");
  const decoded=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:SIDE*SIDE/1_000_000,maxMemoryUsageInMB:24,
    tolerantDecoding:false});
  if(decoded.width<1||decoded.height<1||decoded.width>SIDE||decoded.height>SIDE)throw new Error("Invalid JPEG dimensions");
  for(const quality of [82,66,50]){
    // Encode only decoded pixels. The output never retains supplied EXIF, comments, or other metadata.
    const clean=jpeg.encode({data:decoded.data,width:decoded.width,height:decoded.height},quality).data;
    if(clean.length>LIMIT)continue;
    let binary="";
    for(let offset=0;offset<clean.length;offset+=4096)
      binary+=String.fromCharCode(...clean.subarray(offset,offset+4096));
    return btoa(binary);
  }
  throw new Error("JPEG exceeds CV photo limit");
}
