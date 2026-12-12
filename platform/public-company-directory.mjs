const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;
export async function startPublicCompanyDirectory({config,windowRef=globalThis.window}={}){
  if(config?.enabled!==true||windowRef.location.origin!==config.appOrigin||
    windowRef.location.pathname!=="/companies.html"||windowRef.navigator.serviceWorker?.controller)return;
  const doc=windowRef.document,root=doc.getElementById("company-directory");
  if(!root)return;
  const el=(tag,text="")=>{const n=doc.createElement(tag);n.textContent=text;return n;};
  const title=el("h1","دليل الشركات"),status=el("p"),cards=el("section"),more=el("button","عرض شركات تانية");
  status.setAttribute("role","status");more.type="button";more.hidden=true;
  const home=el("a","ارجع إلى TeamHub");home.href="/";
  root.replaceChildren(title,status,cards,more,home);
  const params=new URLSearchParams(windowRef.location.search),slug=params.get("company");
  const dataFor=row=>{
    if(typeof row?.slug!=="string"||!SLUG.test(row.slug)||typeof row.name!=="string"||typeof row.summary!=="string")
      throw Error("Invalid page");
    return row;
  };
  let cursor=null,busy=false;
  async function request(body){
    const response=await windowRef.fetch(config.backendOrigin+"/functions/v1/public-company-directory",{
      method:"POST",credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",
      headers:{apikey:config.publishableKey,"Content-Type":"application/json"},body:JSON.stringify(body),
    });
    if(response.status===404&&body.action==="page")return null;
    if(!response.ok)throw Error("Unavailable");
    return response.json();
  }
  function render(entry,detail){
    const card=el("article");
    if(detail&&typeof entry.logo_png==="string"&&entry.logo_png.length<=174764&&/^[A-Za-z0-9+/]+={0,2}$/.test(entry.logo_png)){
      const image=el("img");image.alt="شعار "+entry.name;image.src="data:image/png;base64,"+entry.logo_png;card.append(image);
    }
    const head=el("h2",detail?entry.name:"");
    if(!detail){const link=el("a",entry.name);link.href="/companies.html?company="+encodeURIComponent(entry.slug);head.append(link);}
    card.append(head,el("p",entry.summary));cards.append(card);
  }
  async function load(){
    if(busy)return;
    busy=true;more.disabled=true;status.textContent="جارٍ التحميل…";
    try{
      const result=await request(cursor?{action:"directory",after:cursor}:{action:"directory"});
      if(!Array.isArray(result.entries)||result.entries.length>25)throw Error("Invalid entries");
      const entries=result.entries.map(dataFor);
      if(entries.some((row,i)=>row.slug<=(entries[i-1]?.slug??cursor??"")))throw Error("Invalid cursor");
      entries.forEach(entry=>render(entry,false));
      status.textContent=entries.length?"":cursor?"مفيش شركات تانية.":"مفيش شركات ناشرة صفحاتها حاليًا.";
      if(entries.length)cursor=entries.at(-1).slug;
      more.textContent="عرض شركات تانية";more.hidden=entries.length!==25;
    }catch{status.textContent="تعذّر تحميل الدليل. جرّب تاني.";more.textContent="جرّب تاني";more.hidden=false;}
    finally{busy=false;more.disabled=false;}
  }
  more.onclick=()=>void load();
  if(slug===null){await load();return;}
  const back=el("a","ارجع للدليل");back.href="/companies.html";root.insertBefore(back,home);
  if(params.getAll("company").length!==1||!SLUG.test(slug)){status.textContent="الصفحة دي مش متاحة.";return;}
  status.textContent="جارٍ تحميل صفحة الشركة…";
  try{
    const response=await request({action:"page",slug});
    if(response===null){status.textContent="الصفحة دي مش متاحة.";return;}
    const entry=dataFor(response.page);
    if(entry.slug!==slug)throw Error("Mismatched page");
    status.textContent="";render(entry,true);
    if(config.interestSendEnabled===true){
      const interest=el("a","حابب أشتغل معاكم");
      interest.href="/personal?interest="+encodeURIComponent(slug);
      cards.append(interest);
    }
  }catch{status.textContent="تعذّر تحميل صفحة الشركة.";}
}
const element=globalThis.document?.getElementById("company-directory-config");
if(element)void startPublicCompanyDirectory({config:JSON.parse(element.textContent)});
