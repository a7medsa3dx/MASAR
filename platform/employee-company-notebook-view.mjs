import {EMPLOYEE_NOTEBOOK_LIMIT, loadCompanyEmployeeNotes, loadCompanyEmployeeTasks} from "./company-employee-notebook-client.mjs";
import {mountEmployeePrivateNoteComposer} from "./company-employee-private-note-composer.mjs";

const CONTEXT_EVENT = "teamhub:company-context-change";

/** Mount into a dedicated host in the verified employee dashboard. Destroy it when the host leaves. */
export function mountEmployeeCompanyNotebook({
  root, windowRef = globalThis.window, provider, supabase, employeeId,
  enabled = windowRef?.TEAMHUB_EMPLOYEE_COMPANY_NOTEBOOK_ENABLED === true,
  completionEnabled=windowRef?.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED===true,
} = {}) {
  if (enabled !== true || provider?.enabled !== true) return null;
  const doc = root?.ownerDocument;
  if (!doc?.createElement || !windowRef?.addEventListener) return null;

  let revision = 0;
  let destroyed = false;
  const add = (parent, tag, content) => {
    const node = doc.createElement(tag);
    if (content !== undefined) node.textContent = content;
    parent.append(node);
    return node;
  };

  function render() {
    if (destroyed) return;
    const ticket = ++revision;
    root.replaceChildren();
    const snapshot = provider.getSnapshot();
    const active = snapshot.company?.active;
    const gate = snapshot.gate;
    if (snapshot.authStatus !== "authenticated" || snapshot.userId !== employeeId ||
      gate?.allowed !== true || gate.decision !== "open_dashboard" || gate.role !== "member" ||
      !active || doc.body?.dataset?.preview === "1") return;

    const lang = (windowRef.getAppLocale?.() ?? doc.documentElement?.lang) === "en" ? "en" : "ar";
    const text = (ar, en) => lang === "en" ? en : ar;
    const dates = new Intl.DateTimeFormat(lang, {dateStyle:"medium", timeStyle:"short", timeZone:"Africa/Cairo"});
    const section = add(root, "section");
    section.style.overflowWrap = "anywhere";
    const heading = text("ملاحظاتي ومهامي", "My notes and tasks");
    section.setAttribute("aria-label", heading);
    add(section, "h2", heading);

    function current() {
      const latest = provider.getSnapshot();
      return !destroyed && ticket === revision && provider.enabled === true &&
        doc.body?.dataset?.preview !== "1" && latest.authStatus === "authenticated" &&
        latest.userId === employeeId && latest.company?.active === active &&
        latest.gate?.companyId === gate.companyId && latest.gate.role === "member" &&
        latest.gate.allowed === true && latest.gate.decision === "open_dashboard";
    }

    function show({label, load, empty, error, retryLabel, task}) {
      const group = add(section, "section");
      group.setAttribute("aria-label", label);
      add(group, "h3", label);
      const status = add(group, "p");
      status.setAttribute("role", "status");
      let retry = null;
      let loading = false, completing=false;
      const filterLabel = task ? add(group, "label", text("حالة المهمة ", "Task status ")) : null;
      const filter = filterLabel ? add(filterLabel, "select") : null;
      if (filter) {
        for (const [key, name] of [
          ["all", text("كل المهام", "All tasks")],
          ["open", text("المهام المفتوحة", "Open tasks")],
          ["completed", text("المهام المكتملة", "Completed tasks")],
        ]) add(filter, "option", name).value = key;
        filter.value = "all";
        filterLabel.hidden = true;
      }
      const composer = !task && windowRef.TEAMHUB_EMPLOYEE_PRIVATE_NOTE_CREATE_ENABLED === true
        ? add(group, "div") : null;
      let composerMounted = false;
      const entries = add(group, "ul");
      let taskResult = null;

      function showRows(result) {
        if (!current() || !result?.isCurrent()) return;
        const items = result.rows;
        const state = filter?.value;
        const shown = !task || state === "all" ? items :
          items.filter(row => row.completed === (state === "completed"));
        entries.replaceChildren();
        if (filterLabel) filterLabel.hidden = !items.length;
        const limitHint = task && items.length === EMPLOYEE_NOTEBOOK_LIMIT
          ? text(" القائمة بتعرض آخر ١٠٠ مهمة حسب آخر تحديث.", " Showing the 100 most recently updated tasks.")
          : "";
        status.textContent = (!items.length ? empty : !shown.length
          ? text("مفيش مهام بالحالة دي في القائمة.", "No tasks with this status in the current list.")
          : task ? text(`المعروض: ${shown.length} من ${items.length}.`, `Showing ${shown.length} of ${items.length} tasks.`) : "") + limitHint;
        for (const row of shown) {
          const item = add(entries, "li");
          if (row.title) add(item, "h4", row.title).setAttribute("dir", "auto");
          const body = add(item, "p", row.body);
          body.setAttribute("dir", "auto");
          body.style.whiteSpace = "pre-wrap";
          add(item, "small", row.visibility === "company"
            ? text("مرئية داخل الشركة فقط", "Visible within this company")
            : text("خاصة", "Private"));
          if (task) {
            add(item, "p", row.completed ? text("مكتملة", "Completed") : text("غير مكتملة", "Incomplete"));
            if(result.canComplete?.(row.id)){
              const mark=add(item,"button",text("علّم كمكتملة","Mark complete"));
              mark.type="button";
              mark.onclick=()=>{
                if(!current()||loading||completing||taskResult!==result)return;
                mark.remove();
                const confirm=add(item,"button",text("أكّد إكمال المهمة","Confirm completion"));
                confirm.type="button";
                const cancel=add(item,"button",text("إلغاء","Cancel"));cancel.type="button";
                cancel.onclick=()=>showRows(result);
                confirm.onclick=async()=>{
                  if(!current()||loading||completing||taskResult!==result)return;
                  completing=true;entries.replaceChildren();if(filterLabel)filterLabel.hidden=true;
                  status.textContent=text("بنحفظ حالة المهمة…","Saving task status…");
                  let message;
                  try{
                    const reply=await result.completeTask(row.id,current);
                    message=reply?.completed?text("المهمة بقت مكتملة.","Task marked complete."):
                      reply?.conflict?text("المهمة اتغيّرت. راجع حالتها قبل ما تحاول تاني.","The task changed. Review it before trying again."):
                      text("مقدرناش نأكد الحفظ. راجع حالة المهمة.","Could not confirm completion. Review the task status.");
                  }catch{message=text("مقدرناش نأكد الحفظ. راجع حالة المهمة.","Could not confirm completion. Review the task status.");}
                  finally{completing=false;}
                  if(!current())return;
                  taskResult=null;
                  await refresh(message);
                };
              };
            }
            if (row.dueAt) {
              const due = add(item, "p", text("الموعد ", "Due "));
              add(due, "time", dates.format(new Date(row.dueAt))).dateTime = row.dueAt;
            }
          }
        }
      }
      filter?.addEventListener("change", () => {
        if (!completing&&taskResult && ["all", "open", "completed"].includes(filter.value)) showRows(taskResult);
      });

      async function refresh(message="") {
        if (loading || completing || !current()) return;
        loading = true;
        if (retry) retry.disabled = true;
        status.textContent = text("جارٍ التحميل…", "Loading…");
        try {
          const result = await load({supabase, provider, employeeId,forCompletion:task===true&&completionEnabled===true});
          if (!current()) return;
          if (!result?.isCurrent() || result.companyId !== gate.companyId) throw new Error("Notebook context changed.");
          if (retry) { retry.remove(); retry = null; }
          if (task) taskResult = result;
          showRows(result);
          if(composer&&!composerMounted){
            composerMounted=true;
            mountEmployeePrivateNoteComposer({host:composer,provider,supabase,employeeId,windowRef,isCurrent:current,text,
              onSaved:()=>{void refresh();}});
          }
          if(message)status.textContent=message+" "+status.textContent;
        } catch {
          if (!current()) return;
          status.textContent = error;
          if (!retry) {
            retry = add(group, "button", retryLabel);
            retry.type = "button";
            retry.className = "btn sec";
            retry.addEventListener("click", () => { if (retry) void refresh(); });
          }
          retry.disabled = false;
        } finally {
          loading = false;
        }
      }
      void refresh();
    }

    show({
      label:text("ملاحظاتي", "My notes"), load:loadCompanyEmployeeNotes,
      empty:text("مفيش ملاحظات في الشركة دي.", "No notes in this company."),
      error:text("تعذر تحميل ملاحظات الشركة دي.", "Could not load notes for this company."),
      retryLabel:text("أعد تحميل الملاحظات", "Retry notes"),
    });
    show({
      label:text("مهامي", "My tasks"), load:loadCompanyEmployeeTasks, task:true,
      empty:text("مفيش مهام في الشركة دي.", "No tasks in this company."),
      error:text("تعذر تحميل مهام الشركة دي.", "Could not load tasks for this company."),
      retryLabel:text("أعد تحميل المهام", "Retry tasks"),
    });
  }

  windowRef.addEventListener(CONTEXT_EVENT, render);
  render();
  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ++revision;
      windowRef.removeEventListener(CONTEXT_EVENT, render);
      root.replaceChildren();
    },
  });
}

/** Attach the notebook to Today without reopening legacy writes. */
export function installEmployeeCompanyNotebook({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_COMPANY_NOTEBOOK_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef.document,dashboard=doc?.getElementById("employeeDashboardSection");
  const pane=dashboard?.querySelector('.emp-tab[data-tab="today"]');
  if(!pane)return null;
  const panel=doc.createElement("details"),title=doc.createElement("summary"),host=doc.createElement("div");
  panel.dataset.employeeCompanyNotebook="";panel.className="card";panel.style.gridColumn="1/-1";
  panel.append(title,host);pane.append(panel);
  let mounted=null,active=null,actor=null,locale=null,closed=false;
  const reset=()=>{mounted?.destroy();mounted=null;host.replaceChildren();};
  function sync(){
    if(closed)return;
    const s=provider.getSnapshot(),id=windowRef.APP?.profile?.id;
    const context=s.company?.active;
    const lang=(windowRef.getAppLocale?.()??doc.documentElement.lang)==="en"?"en":"ar";
    const visible=!dashboard.hidden&&!dashboard.classList.contains("hidden")&&pane.classList.contains("on")&&
      doc.body?.dataset?.preview!=="1"&&s.authStatus==="authenticated"&&s.userId===id&&Boolean(id)&&
      s.gate?.allowed===true&&s.gate?.decision==="open_dashboard"&&s.gate?.role==="member"&&
      context?.actor?.user_id===id&&context.actor.company_id===s.gate.companyId&&context.company?.id===s.gate.companyId;
    panel.hidden=!visible;panel.style.display=visible?"":"none";
    title.textContent=lang==="en"?"My notes and tasks":"ملاحظاتي ومهامي";
    if(!visible||context!==active||id!==actor){
      panel.open=false;reset();
      active=visible?context:null;actor=visible?id:null;
    }else if(locale!==lang)reset();
    locale=lang;
    if(!panel.open)reset();
    else if(!mounted&&visible)mounted=mountEmployeeCompanyNotebook({root:host,windowRef,provider,supabase,employeeId:id,enabled:true});
  }
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(dashboard,{attributes:true,attributeFilter:["class","hidden"]});
  observer?.observe(pane,{attributes:true,attributeFilter:["class"]});
  observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  panel.addEventListener("toggle",sync);
  windowRef.addEventListener(CONTEXT_EVENT,sync);sync();
  return Object.freeze({destroy(){closed=true;observer?.disconnect();reset();panel.remove();windowRef.removeEventListener(CONTEXT_EVENT,sync);}});
}
