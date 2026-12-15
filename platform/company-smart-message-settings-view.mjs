import {createCompanySmartMessageSettingsClient,supportsCompanySmartMessageOption} from "./company-smart-message-settings-client.mjs";

export function installCompanySmartMessageSettingsView({windowRef, getProvider, routeAllowed, loadEmployees, supabase, preview}) {
  const $ = id => windowRef.document.getElementById(id);
  const field = key => $("smartMessage"+key);
  const employee = field("Employee"), event = field("Event"), status = field("Status");
  const save = $("saveSmartMessageButton"), reload = $("reloadCompanySmartMessageButton");
  const fields = {
    title:"Title",body:"Body",enabled:"Enabled",visual_style:"Style",animation:"Animation",
    message_size:"Size",accent_color:"Color",sound_enabled:"SoundEnabled",sound_type:"SoundType"
  };
  const defaults = {title:"",body:"",enabled:true,visual_style:"success",animation:"fade",
    message_size:"large",accent_color:"#1c7890",sound_enabled:true,sound_type:"soft"};
  const visible = () => !$("smartMessagesSection").classList.contains("hidden");
  const copy = (ar,en) => windowRef.document.documentElement.lang === "en" ? en : ar;
  const enabled = () => active && visible() && routeAllowed();
  let active = false, epoch = 0, roster = new Set(), rosterScope = null;
  const scope = () => {
    const provider = getProvider(), snap = provider?.getSnapshot();
    return [provider,snap?.userId,snap?.gate?.companyId,snap?.gate?.role];
  };
  const same = expected => expected?.every((v,i)=>v===scope()[i]) === true;
  const client = createCompanySmartMessageSettingsClient({supabase,getProvider,enabled,getSelection:()=>({
    employeeId:employee.value,eventKey:event.value,inRoster:same(rosterScope)&&roster.has(employee.value)
  })});
  const current = (at,expected) => at === epoch && enabled() && same(expected);
  function paint(settings = defaults) {
    for(const [key,id] of Object.entries(fields)) {
      const el=field(id);
      if(typeof defaults[key] === "boolean") el.checked=settings[key];
      else el.value=settings[key];
    }
    preview();
  }
  function placeholder(ar,en) {
    const option=windowRef.document.createElement("option");
    option.value=""; option.textContent=copy(ar,en);
    employee.replaceChildren(option);
  }
  const unsupported = new Set();
  function limitOptions() {
    for (const [key,element] of [["event_key",event],...["visual_style","animation","message_size","sound_type"].map(key=>[key,field(fields[key])])]) {
      for (const option of element.options) {
        if (option.value && !option.disabled && !supportsCompanySmartMessageOption(key,option.value)) {
          option.disabled=true; unsupported.add(option);
        }
      }
      if (element.selectedOptions[0]?.disabled) element.value=key==="event_key"?"":defaults[key];
    }
  }
  function invalidate() {
    ++epoch;
    client.invalidate();
    save.disabled=true; reload.disabled=false;
  }
  function clear() {
    if(!active) return;
    invalidate();
    active=false; roster=new Set(); rosterScope=null;
    for (const option of unsupported) option.disabled=false;
    unsupported.clear();
    placeholder("اختر الموظف","Choose an employee");
    employee.disabled=false;
    paint();
    status.textContent="";
    reload.hidden=true;
    $("deleteSmartMessageButton").hidden=false;
    save.disabled=false;
  }
  async function open() {
    invalidate();
    active=true; roster=new Set(); rosterScope=null;
    reload.hidden=false;
    reload.textContent=copy("إعادة تحميل الإعدادات","Reload settings");
    $("deleteSmartMessageButton").hidden=true;
    limitOptions();
    paint();status.style.color="";
    placeholder("اختر الموظف","Choose an employee");
    employee.disabled=true;
    const at=epoch, bound=scope();
    if (!enabled()) {
      status.textContent=copy("الإعدادات غير متاحة للشركة الحالية.","Settings are unavailable for this company.");
      return;
    }
    status.textContent=copy("جارٍ تحميل الموظفين…","Loading employees…");
    try {
      const rows=await loadEmployees(()=>current(at,bound));
      if(!current(at,bound))return;
      for(const row of rows){
        if(row.active!==true || typeof row.id!=="string" || roster.has(row.id))continue;
        const option=windowRef.document.createElement("option");
        option.value=row.id;option.textContent=[row.employee_code,row.full_name].filter(Boolean).join(" - ");
        employee.append(option);roster.add(row.id);
      }
      rosterScope=bound; employee.disabled=false;
      status.textContent=copy("اختر الموظف والمناسبة لمراجعة الإعدادات.","Choose an employee and an occasion to review settings.");
    }catch{
      if(current(at,bound))status.textContent=copy("تعذر تحميل الموظفين. أعد التحميل.","Employees could not load. Reload to try again.");
    }
  }
  async function read() {
    invalidate();
    if(!enabled())return;
    const at=epoch,bound=scope();
    paint();status.style.color="";
    if(!employee.value || !event.value){
      status.textContent=copy("اختر الموظف والمناسبة أولًا.","Choose an employee and an occasion first.");
      return;
    }
    status.textContent=copy("جارٍ تحميل الإعدادات…","Loading settings…");
    const data=await client.read();
    if(!current(at,bound) || data.state==="stale")return;
    if(data.state==="reviewed") {
      if(data.settings)paint(data.settings);
      save.disabled=false;
      status.textContent=data.settings ? copy("تم تحميل الإعدادات.","Settings loaded.") :
        copy("مفيش إعدادات محفوظة للمناسبة دي.","No settings saved for this occasion.");
    } else status.textContent=copy("تعذر تأكيد الإعدادات. أعد تحميلها قبل الحفظ.","Settings could not be confirmed. Reload before saving.");
  }
  async function submit() {
    if(!enabled()||!client.canSave())return;
    const at=epoch,bound=scope();
    save.disabled=true;reload.disabled=true;status.style.color="";
    const values=Object.fromEntries(Object.entries(fields).map(([key,id])=>[
      key,typeof defaults[key] === "boolean" ? field(id).checked :
        ["title","body"].includes(key) ? field(id).value.trim() : field(id).value
    ]));
    status.textContent=copy("جارٍ حفظ الإعدادات…","Saving settings…");
    const receipt=await client.save(values,true);
    if(!current(at,bound) || receipt.state==="stale")return;
    reload.disabled=false;
    if(receipt.state==="invalid"){
      save.disabled=!client.canSave();
      status.textContent=copy("راجع العنوان ونص الرسالة.","Check the message title and body.");
    }else if(receipt.state==="saved"){
      status.textContent=copy("الإعدادات محفوظة. لم تُرسل رسالة. أعد التحميل قبل حفظ جديد.","Settings saved. No message was sent. Reload before saving again.");
    }else{
      status.textContent=copy("لم يتأكد الحفظ. أعد تحميل الإعدادات قبل المحاولة.","Save was not confirmed. Reload settings before trying again.");
    }
  }
  function refreshScope(){
    if(!active)return;
    if(!visible()){ clear(); return; }
    void open();
  }
  reload.addEventListener("click",()=>{ if(active) void (employee.value&&same(rosterScope)?read():open()); });
  windowRef.addEventListener("teamhub:company-context-change",refreshScope);
  // Do not call Auth or any other SDK operation synchronously inside the Auth lock.
  supabase.auth.onAuthStateChange?.(()=>{
    if(!active)return;
    invalidate(); rosterScope=null; paint();
    placeholder("أعد تحميل الإعدادات","Reload settings");
    employee.disabled=true;reload.disabled=false;
    status.textContent=copy("اتغيرت الجلسة. أعد التحميل.","Session changed. Reload settings.");
  });
  return Object.freeze({open,read,submit,clear});
}
