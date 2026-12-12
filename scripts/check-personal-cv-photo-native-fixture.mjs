/** One-photo lifecycle on the real CV handler and exact SQL, in the disposable Auth fixture. */
import assert from "node:assert/strict";
import {realpath} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {buildPersonalCvHandler} from "../supabase/functions/personal-cv/handler.mjs";

export async function checkPersonalCvPhoto({db,session,options,call,fields,jpegPath}){
  const jpegUrl=pathToFileURL(await realpath(jpegPath)).href;
  const {default:jpeg}=await import(jpegUrl);
  const hooks=registerHooks({resolve(specifier,context,next){
    return next(specifier==="npm:jpeg-js@0.4.4"?jpegUrl:specifier,context);
  }});
  let normalisePersonalCvImage;
  try{
    ({normalisePersonalCvImage}=await import("../supabase/functions/personal-cv/normalise-image.ts"));
  }finally{hooks.deregister();}
  const handler=buildPersonalCvHandler({...options,normaliseImage:normalisePersonalCvImage});
  const send=body=>call(handler,body);
  const save={action:"save",fields,public_fields:[],image_public:false};
  const summary=(has_image,image_public=false)=>[200,{success:true,profile:{fields,public_fields:[],has_image,image_public}}];
  const testImage=(red,blue)=>{
    const pixels=new Uint8Array(8*8*4);
    for(let i=0;i<pixels.length;i+=4){pixels[i]=red;pixels[i+2]=blue;pixels[i+3]=255;}
    return Buffer.from(jpeg.encode({data:pixels,width:8,height:8},91).data).toString("base64");
  };
  const images=[testImage(220,20),testImage(20,220)];
  assert.deepEqual(await send({...save,image:images[0]}),summary(true));
  const load=async()=>{
    const [status,body]=await send({action:"image"});
    assert.equal(status,200);
    assert.equal(body.success,true);
    return body.image_base64;
  };
  const first=await load();
  const a=jpeg.decode(Buffer.from(first,"base64"),{useTArray:true}).data;
  assert.ok(a[0]>a[2],"First image did not round-trip");
  const publicRead={action:"public_image",profile_id:session.user.id};
  const publicPhoto=image_base64=>[200,{success:true,image_base64}];
  assert.deepEqual(await send(publicRead),publicPhoto(null));
  assert.equal((await send({...save,image:images}))[0],400,"Only a single photo is accepted");
  assert.equal((await send({...save,attachments:["cv.pdf"]}))[0],400,"CV has no attachments");
  assert.equal(await load(),first);

  assert.deepEqual(await send({...save,image:images[1]}),summary(true));
  const second=await load();
  const b=jpeg.decode(Buffer.from(second,"base64"),{useTArray:true}).data;
  assert.ok(b[2]>b[0],"Second image did not replace the first");
  assert.deepEqual(await send(save),summary(true)); // Updating text without a photo field keeps the existing image.
  assert.equal(await load(),second);
  assert.deepEqual(await send(publicRead),publicPhoto(null));
  const ownerRows=async()=> (await db.query(`select fields,image_jpeg is not null as has_image,image_public
    from private.personal_cvs where user_id=$1`,[session.user.id])).rows;
  assert.deepEqual(await ownerRows(),[{fields,has_image:true,image_public:false}]);
  assert.deepEqual(await send({...save,image_public:true}),summary(true,true));
  assert.deepEqual(await send(publicRead),publicPhoto(second));
  assert.deepEqual(await send({...save,image:null}),summary(false));
  assert.equal(await load(),null);
  assert.deepEqual(await send(publicRead),publicPhoto(null));
  assert.deepEqual(await ownerRows(),[{fields,has_image:false,image_public:false}]);
  console.log("Personal CV: real JPEG save, replacement and removal preserved text and one photo slot; privacy and attachment refusal passed.");
}
