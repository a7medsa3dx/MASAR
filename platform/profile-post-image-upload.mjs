const PNG = "image/png";
const MAX_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function createSessionCheck(supabase,sessionUserId){
  return async()=>{
    const {data,error}=await supabase.auth.getSession();
    const value=data?.session;
    if(error||value?.user?.id!==sessionUserId||value.user.is_anonymous===true||!value.access_token)throw new Error("Profile post session changed");
    return value;
  };
}

export function createProfilePostImageUploader({supabase,sessionUserId}){
  const session=createSessionCheck(supabase,sessionUserId);
  return async ({post,attempt,canStart})=>{
    if(post.visibility!=="private"||!UUID.test(post.id)||!UUID.test(attempt.id)||
      !Number.isInteger(attempt.slot)||attempt.slot<1||attempt.slot>4||!validPngFile(attempt.file)){
      throw new Error("Invalid profile post image upload");
    }
    const current=await session();
    if(!canStart())throw new Error("Profile post editor closed");
    const {data,error}=await supabase.functions.invoke("profile-post-images",{
      method:"POST",
      body:attempt.file,
      headers:{
        Authorization:"Bearer "+current.access_token,
        "Content-Type":PNG,
        "X-TeamHub-Post-Id":post.id,
        "X-TeamHub-Upload-Id":attempt.id,
        "X-TeamHub-Image-Slot":String(attempt.slot),
      },
    });
    await session();
    if(error)throw error;
    if(typeof data?.image_id!=="string"||!UUID.test(data.image_id)||
      data.ordinal!==attempt.slot||data.mime_type!==PNG)throw new Error("Invalid image upload receipt");
    return data.image_id;
  };
}

export function createProfilePostImageReader({supabase,sessionUserId}){
  const session=createSessionCheck(supabase,sessionUserId);
  const imageTypes=new Set([PNG,"image/jpeg","image/webp"]);
  async function read(body,isCurrent){
    const current=await session();
    if(!isCurrent())return null;
    const {data,error}=await supabase.functions.invoke("profile-post-images",{
      body,headers:{Authorization:"Bearer "+current.access_token},
    });
    await session();
    if(!isCurrent())return null;
    if(error)throw error;
    return data;
  }
  return {
    async list(post,isCurrent){
      const result=await read({action:"list",post_id:post.id},isCurrent);
      const images=result?.images;
      if(!Array.isArray(images)||images.length>4)return [];
      const slots=new Set(),ids=new Set();
      for(const image of images){
        if(typeof image?.image_id!=="string"||!UUID.test(image.image_id)||ids.has(image.image_id.toLowerCase())||
          !Number.isInteger(image.ordinal)||image.ordinal<1||image.ordinal>4||slots.has(image.ordinal)||
          !imageTypes.has(image.mime_type))return [];
        slots.add(image.ordinal);ids.add(image.image_id.toLowerCase());
      }
      return images;
    },
    async download(post,image,isCurrent){
      // FunctionsClient parses image/* as text. Read the binary Edge
      // response directly from the same configured Supabase project.
      if(!supabase.supabaseUrl||!supabase.supabaseKey)return null;
      const endpoint=new URL("/functions/v1/profile-post-images",supabase.supabaseUrl);
      const current=await session();
      if(!isCurrent())return null;
      const response=await fetch(endpoint,{
        method:"POST",redirect:"error",cache:"no-store",
        headers:{Authorization:"Bearer "+current.access_token,apikey:supabase.supabaseKey,"Content-Type":"application/json"},
        body:JSON.stringify({action:"download",post_id:post.id,image_id:image.image_id}),
      });
      if(!isCurrent()||!response.ok||response.headers.get("content-type")!==image.mime_type||
        Number(response.headers.get("content-length"))>MAX_BYTES){
        await response.body?.cancel();
        return null;
      }
      const blob=await response.blob();
      await session();
      return isCurrent()&&blob.size>0&&blob.size<=MAX_BYTES?blob:null;
    },
  };
}

function validPngFile(file){
  return file?.type===PNG&&file.size>0&&file.size<=MAX_BYTES;
}

// A shared per-post map keeps in-flight and unconfirmed attempts stable across editor reopens.
export function mountProfilePostImageUpload({root,element,tr,post,attempts,upload,reader,isCurrent}){
  const slotLabel=element("label",tr("مكان الصورة","Image slot")),slot=element("select");
  const label=element("label",tr("صورة PNG (لحد ٥ ميبيبايت)","PNG image (up to 5 MiB)"));
  const file=element("input"),preview=element("img"),status=element("p");
  const submit=element("button"),cancel=element("button",tr("إلغاء اختيار الصورة","Cancel image selection"));
  file.type="file";file.accept=PNG;submit.type=cancel.type="button";
  status.setAttribute("role","status");
  preview.style.maxWidth="100%";preview.style.maxHeight="16rem";preview.style.objectFit="contain";
  const options=[];
  for(let i=1;i<=4;i++){
    const option=element("option",String(i));
    option.value=String(i);slot.append(option);options.push(option);
  }
  slot.value=String([...attempts].find(([,attempt])=>!attempt.imageId)?.[0]??1);
  slotLabel.append(slot);label.append(file);
  root.replaceChildren(slotLabel,label,preview,status,submit,cancel);

  const saved=new Map();
  let selected=null,shownFile=null,previewUrl=null,destroyed=false,observed=null,message="";
  let savedBlob=null,downloadVersion=0,interacted=false;
  const occupiedText=tr("مشغول","Occupied");
  const current=()=>!destroyed&&isCurrent();
  const attemptAtSlot=()=>attempts.get(Number(slot.value));
  function setPreview(blob){
    if(shownFile===blob)return;
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    shownFile=blob;previewUrl=blob?URL.createObjectURL(blob):null;
    preview.hidden=!previewUrl;
    if(previewUrl)preview.src=previewUrl;
    else preview.removeAttribute("src");
  }
  async function loadPreview(){
    const ticket=++downloadVersion, image=saved.get(Number(slot.value));
    savedBlob=null;
    render();
    if(!image)return;
    const stillCurrent=()=>current()&&ticket===downloadVersion;
    try{
      const blob=await reader.download(post,image,stillCurrent);
      if(stillCurrent()){
        savedBlob=blob;
        render();
      }
    }catch{ /* The occupied slot remains visible when preview access is denied. */ }
  }
  function render(){
    if(!current())return;
    const attempt=attemptAtSlot(),pending=attempt?.pending;
    const occupied=saved.has(Number(slot.value))||Boolean(attempt?.imageId);
    for(const option of options){
      const ordinal=Number(option.value);
      option.textContent=saved.has(ordinal)||attempts.get(ordinal)?.imageId
        ?option.value+" — "+occupiedText:option.value;
    }
    preview.alt=occupied?tr("الصورة المحفوظة","Saved image"):tr("معاينة الصورة المختارة","Selected image preview");
    setPreview(occupied?savedBlob:attempt?.file??selected);
    preview.hidden=!previewUrl;
    label.hidden=occupied||Boolean(attempt);
    slot.disabled=Boolean(pending);
    cancel.hidden=!selected;
    submit.disabled=Boolean(pending)||occupied||!(attempt?.file||selected);
    submit.textContent=attempt?.file&&!pending?tr("إعادة محاولة الرفع","Retry upload"):tr("رفع الصورة","Upload image");
    status.textContent=pending?tr("جارٍ رفع الصورة…","Uploading image…"):
      attempt?.imageId?tr("اترفعت الصورة.","Image uploaded."):
      occupied?tr("مكان الصورة مشغول.","Image slot occupied."):attempt?.error||message;
    if(pending&&pending!==observed){
      observed=pending;
      pending.then(render);
    }
  }
  function clearSelection(){
    selected=null;file.value="";message="";
  }
  file.addEventListener("change",()=>{
    if(!current()||attemptAtSlot()||saved.has(Number(slot.value)))return;
    interacted=true;
    const choice=file.files?.[0];
    selected=validPngFile(choice)?choice:null;
    message=choice&&!selected?tr("اختار ملف PNG لحد ٥ ميبيبايت.","Choose a PNG file up to 5 MiB."):"";
    if(!selected)file.value="";
    render();
  });
  cancel.addEventListener("click",()=>{
    if(!current())return;
    clearSelection();render();file.focus?.();
  });
  slot.addEventListener("change",()=>{
    if(!current())return;
    interacted=true;
    clearSelection();void loadPreview();
  });
  submit.addEventListener("click",()=>{
    if(!current())return;
    const ordinal=Number(slot.value);
    let attempt=attemptAtSlot();
    if(saved.has(ordinal)||attempt?.pending||attempt?.imageId||(!attempt&&!selected))return;
    interacted=true;
    if(!attempt){
      attempt={id:crypto.randomUUID(),slot:ordinal,file:selected};
      attempts.set(ordinal,attempt);
      clearSelection();
    }
    attempt.pending=Promise.resolve().then(async()=>{
      try{
        attempt.imageId=await upload({post,attempt,canStart:current});
        attempt.file=null;
        attempt.error="";
      }catch(error){
        const statusCode=error?.context?.status;
        if([400,401,403,405,409,413,415,422,429].includes(statusCode)){
          attempts.delete(ordinal);
          const reason=statusCode===400
            ?tr("ملف PNG غير صالح. اختار ملف تاني.","Invalid PNG. Choose another file.")
            :statusCode===409
              ?tr("المكان أو الطلب متعارض. جرّب مكان تاني.","The image slot or request conflicts. Try another slot.")
              :statusCode===429
                ?tr("وصلت لحد الرفع. استنى قبل ما تختار الصورة.","Upload limit reached. Wait before selecting a file.")
                :tr("الرفع اترفض. راجع الملف أو صلاحية الدخول.","Upload rejected. Check the file or your access.");
          if(current())message=reason;
        }else{
          attempt.error=tr("ما قدرناش نأكد الرفع. حاول تاني بنفس الصورة.","Could not confirm the upload. Retry with the same image.");
        }
      }finally{attempt.pending=null;}
    });
    render();
    return attempt.pending;
  });
  render();
  reader.list(post,current).then(images=>{
    if(!current())return;
    for(const image of images)saved.set(image.ordinal,image);
    if(!interacted&&!attemptAtSlot()&&images.length)slot.value=String(images[0].ordinal);
    if(saved.has(Number(slot.value)))clearSelection();
    return loadPreview();
  }).catch(()=>{ /* Upload availability is independent from the service read flag. */ });
  return Object.freeze({destroy(){destroyed=true;setPreview(null);root.replaceChildren();}});
}
