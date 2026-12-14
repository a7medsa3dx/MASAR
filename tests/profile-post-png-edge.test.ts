import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { crc32, deflateSync } from "node:zlib";
// @deno-types="npm:@types/pngjs@6.0.5"
import { PNG } from "npm:pngjs@7.0.0";
import {normaliseProfilePostPng} from "../supabase/functions/_shared/normalise-profile-post-png.ts";

const pixel=Buffer.from([34,65,17,255,199,4,55,0]);
const source=new PNG({width:2,height:1});source.data=pixel;
const sample=PNG.sync.write(source,{colorType:6});
function chunk(type:string,value:Uint8Array){
  const output=Buffer.alloc(12+value.length);
  output.writeUInt32BE(value.length,0);output.write(type,4,4,"ascii");
  output.set(value,8);output.writeUInt32BE(crc32(output.subarray(4,-4)),output.length-4);
  return output;
}
const header=sample.subarray(16,29);
const combine=(...chunks:Uint8Array[])=>Buffer.concat([sample.subarray(0,8),...chunks,chunk("IEND",new Uint8Array())]);
const validScanlines=Buffer.from([0,...pixel]);
const fromScanlines=(lines:Uint8Array)=>combine(chunk("IHDR",header),chunk("IDAT",deflateSync(lines)));
const reject=(bytes:Uint8Array,declared="image/png")=>assert.rejects(normaliseProfilePostPng(bytes,declared),/Unsupported or invalid PNG/);

Deno.test("normalizes real PNG pixels and strips original metadata and invisible RGB",async()=>{
  const bytes=combine(chunk("IHDR",header),chunk("tEXt",Buffer.from("Author\0private-test")),
    chunk("IDAT",deflateSync(validScanlines)),chunk("eXIf",Buffer.from("nonimage metadata fixture")));
  const image=await normaliseProfilePostPng(bytes,"image/png");
  assert.equal(image.mimeType,"image/png");
  assert.deepEqual([image.width,image.height],[2,1]);
  const clean=Buffer.from(image.bytes),result=PNG.sync.read(clean);
  assert.deepEqual([...result.data],[34,65,17,255,0,0,0,0]);
  for(const metadata of ["tEXt","eXIf","private-test"])assert.equal(clean.includes(metadata),false);
});

Deno.test("valid bounded RGB/alpha images decode using the pinned codec",async()=>{
  const rgb=Buffer.from(header);rgb[9]=2;
  const bytes=combine(chunk("IHDR",rgb),chunk("tRNS",Buffer.from([0,10,0,20,0,30])),
    chunk("IDAT",deflateSync(Buffer.from([0,10,20,30,33,44,55]))));
  const image=await normaliseProfilePostPng(bytes,"image/png");
  assert.deepEqual([...PNG.sync.read(Buffer.from(image.bytes)).data],[0,0,0,0,33,44,55,255]);
});

Deno.test("rejects unsupported envelopes, metadata corruption and trailing bytes",async()=>{
  await reject(sample,"image/jpeg");
  await reject(Buffer.alloc(5*1024*1024+1));
  await reject(sample.subarray(0,-1));
  await reject(Buffer.concat([sample,Buffer.from([0])]));
  const invalidCRC=Buffer.from(sample);invalidCRC[32]^=1;await reject(invalidCRC);
  await reject(combine(chunk("IHDR",header),chunk("acTL",new Uint8Array(8)),chunk("IDAT",deflateSync(validScanlines))));
  await reject(combine(chunk("IHDR",header),chunk("IDAT",deflateSync(validScanlines)),
    ...Array.from({length:512},()=>chunk("tEXt",Buffer.from("fixture\0x")))));
});

Deno.test("rejects over-limit dimensions and nonconforming scanlines before PNG decoding",async()=>{
  const wide=Buffer.from(header);wide.writeUInt32BE(2049,0);
  const pixels=Buffer.from(header);pixels.writeUInt32BE(1500,0);pixels.writeUInt32BE(1500,4);
  const interlaced=Buffer.from(header);interlaced[12]=1;
  for(const candidate of [wide,pixels,interlaced]){
    await reject(combine(chunk("IHDR",candidate),chunk("IDAT",deflateSync(validScanlines))));
  }
  await reject(fromScanlines(Buffer.from([0,...pixel,0])));
  await reject(fromScanlines(Buffer.from([0,...pixel.subarray(0,7)])));
  await reject(fromScanlines(Buffer.from([5,...pixel])));
});
