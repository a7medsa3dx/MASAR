import {checkLinkedReportCustomers,companyReportAppKey} from "./company-linked-report-customer-payload.mjs";

export async function loadCompanyReportCatalog({supabase,scope,current,token}){
  if(!current()||!scope.isCurrent()||typeof token!=="string"||!token.trim())return null;
  const {data,error}=await supabase.functions.invoke("company-employee-daily-report",{
    headers:{Authorization:"Bearer "+token},body:{company_id:scope.companyId,action:"catalog"},
  });
  if(!current()||!scope.isCurrent())return null;
  if(error||data?.success!==true||data.company_id!==scope.companyId||!Array.isArray(data.applications)||data.applications.length>100)
    throw new Error("Company report applications unavailable.");
  const result=[],seen=new Set();
  for(const app of data.applications){
    if(!companyReportAppKey(app?.id)||seen.has(app.id)||typeof app.label!=="string"||!app.label.trim()||app.label.length>120)
      throw new Error("Invalid company report applications.");
    seen.add(app.id);result.push(Object.freeze({id:app.id,label:app.label.trim()}));
  }
  return Object.freeze(result);
}

export function createLinkedReportCustomerEditor({doc,tr,onChange,standalone=false}){
  const el=tag=>doc.createElement(tag);
  const host=el("fieldset"),title=el("legend"),list=el("div"),addCustomer=el("button");
  host.hidden=true;host.setAttribute("data-linked-report-customers","");
  title.textContent=standalone?tr("بيانات العميل","Customer details"):tr("عملاء «معاهم»","Linked customers");
  addCustomer.textContent=tr("إضافة عميل للتقرير","Add linked customer");addCustomer.type="button";
  addCustomer.setAttribute("data-add-linked-customer","");
  host.append(title,list);if(!standalone)host.append(addCustomer);
  let rows=[],catalog=[];
  const wrap=(input,ar,en)=>{const label=el("label");label.textContent=tr(ar,en)+" ";label.append(input);return label;};
  const button=(ar,en,fn)=>{const b=el("button");b.type="button";b.textContent=tr(ar,en);b.onclick=fn;return b;};
  const renumber=()=>{
    rows.forEach((row,i)=>{row.caption.textContent=tr("عميل ","Customer ")+(i+1);});
    addCustomer.disabled=rows.length>=(standalone?1:100);
    onChange();
  };
  addCustomer.onclick=()=>{
    if(host.hidden||host.disabled||!catalog.length||rows.length>=(standalone?1:100))return;
    const block=el("fieldset"),caption=el("legend"),phone=el("input"),handle=el("input"),foreign=el("input"),notes=el("textarea"),apps=el("div");
    const appRows=[];
    block.setAttribute("data-linked-report-customer","");
    phone.type="tel";phone.maxLength=20;handle.maxLength=41;foreign.type="checkbox";notes.maxLength=2000;
    phone.autocomplete=handle.autocomplete="off";
    const read=()=>({phone:phone.value||null,whatsapp_username:handle.value||null,is_foreign:foreign.checked,
      notes:notes.value||null,apps:appRows.map(app=>({application_type_id:app.select.value,amount:app.amount.valueAsNumber}))});
    const row={block,caption,read};rows.push(row);
    function addApp(){
      if(appRows.length>=16)return;
      const line=el("div"),select=el("select"),amount=el("input"),placeholder=el("option");
      line.setAttribute("data-linked-report-app","");select.setAttribute("data-approved-report-app","");
      placeholder.value="";placeholder.textContent=tr("اختار أبلكيشن","Select application");select.append(placeholder);
      for(const item of catalog){const option=el("option");option.value=item.id;option.textContent=item.label;select.append(option);}
      select.required=true;amount.type="number";amount.required=true;amount.min="0.01";amount.max="9999999999.99";amount.step="0.01";
      amount.setAttribute("data-approved-report-amount","");
      const app={line,select,amount};appRows.push(app);
      line.append(wrap(select,"الأبلكيشن","Application"),wrap(amount,"المبلغ","Amount"),button("حذف الأبلكيشن","Remove application",()=>{
        if(appRows.length<=1)return;
        appRows.splice(appRows.indexOf(app),1);line.remove();updateApps();
      }));
      apps.append(line);updateApps();
    }
    function updateApps(){
      for(const app of appRows)app.line.querySelector("button").disabled=appRows.length<=1;
      additional.disabled=appRows.length>=16;
    }
    const additional=button("إضافة أبلكيشن","Add application",addApp);
    block.append(caption,wrap(phone,"تليفون العميل","Customer phone"),wrap(handle,"واتساب","WhatsApp username"),
      wrap(foreign,"رقم دولي","International phone"),wrap(notes,"ملاحظات العميل","Customer notes"),apps,additional);
    if(!standalone)block.append(button("حذف العميل","Remove customer",()=>{rows=rows.filter(value=>value!==row);block.remove();renumber();}));
    list.append(block);addApp();renumber();phone.focus();
  };
  const clear=()=>{rows=[];catalog=[];list.replaceChildren();host.hidden=true;host.disabled=false;renumber();};
  return Object.freeze({host,clear,size:()=>rows.length,setBusy:value=>{host.disabled=value;},
    enable:items=>{clear();catalog=items;host.hidden=!catalog.length;if(standalone&&!host.hidden)addCustomer.onclick();},
    read:()=>{
      if(!rows.length)return [];
      const customers=checkLinkedReportCustomers(rows.map(row=>row.read()),rows.length);
      return customers?.every(row=>row.apps.every(app=>catalog.some(item=>item.id===app.application_type_id)))?customers:null;
    },
  });
}
