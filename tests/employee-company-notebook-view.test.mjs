import test from "node:test";
import assert from "node:assert/strict";
import {mountEmployeeCompanyNotebook} from "../platform/employee-company-notebook-view.mjs";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [north, south, employee] = [1,2,3].map(id);
const stamp = "2026-12-11T09:00:00Z";
const records = [
  {id:id(11), company_id:north, kind:"note", body:"<img src=x> North shared note", share_scope:"all", is_shared:false, share_all:true},
  {id:id(12), company_id:north, kind:"task", body:"North task", is_completed:true, due_at:stamp},
  {id:id(13), company_id:south, kind:"note", body:"South private note", share_scope:"none", is_shared:false, share_all:false},
  {id:id(14), company_id:south, kind:"task", body:"South task", is_completed:false, due_at:null},
].map(row => ({...row, employee_id:employee, title:null, updated_at:stamp}));

class Element extends EventTarget {
  constructor(tag, doc) { super();this.tag = tag; this.ownerDocument = doc; }
  children = [];
  attributes = {};
  style = {};
  text = "";
  set textContent(value) { this.text = value; this.replaceChildren(); }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(" "); }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(child) { child.parent = this; this.children.push(child); }
  replaceChildren() { this.children = []; }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  nodes(tag) { return [...(this.tag === tag ? [this] : []), ...this.children.flatMap(child => child.nodes(tag))]; }
}

function fixture({locale = "en", respond} = {}) {
  const calls = [];
  const windowRef = new EventTarget();
  windowRef.getAppLocale = () => locale;
  const doc = {createElement:tag => new Element(tag, doc), body:{dataset:{}}};
  const root = doc.createElement("div");
  const state = {};
  function choose(companyId) {
    state.authStatus = "authenticated";
    state.userId = employee;
    state.company = {active:{company:{id:companyId}, actor:{company_id:companyId, role:"member", user_id:employee}}};
    state.gate = {companyId, role:"member", allowed:true, decision:"open_dashboard"};
  }
  choose(north);
  const fire = () => windowRef.dispatchEvent(new Event("teamhub:company-context-change"));
  const provider = {enabled:true, getSnapshot:() => state};
  const supabase = {
    from(table) {
      const filters = {};
      calls.push({table, filters});
      return {
        select() { return this; },
        eq(key,value) { filters[key] = value; return this; },
        order() { return this; },
        async limit() {
          const data = records.filter(row => Object.entries(filters).every(([key,value]) => row[key] === value));
          return respond ? respond(filters, data) : {data};
        },
      };
    },
  };
  const options = {root, windowRef, provider, supabase, employeeId:employee};
  return {root, windowRef, calls, options, choose, fire, signOut(){ state.authStatus = "unauthenticated"; fire(); }};
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("notebook is disabled by default and an inactive provider cannot start reads", async () => {
  const h = fixture();
  assert.equal(mountEmployeeCompanyNotebook(h.options), null);
  h.options.provider.enabled = false;
  assert.equal(mountEmployeeCompanyNotebook({...h.options, enabled:true}), null);
  h.fire();
  await settle();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.root.children, []);
});

test("enabled notebook shows two read-only lists, preserving company visibility and literal text", async () => {
  const h = fixture();
  h.windowRef.TEAMHUB_EMPLOYEE_COMPANY_NOTEBOOK_ENABLED = true;
  const mounted = mountEmployeeCompanyNotebook(h.options);
  await settle();
  assert.match(h.root.textContent, /My notes and tasks.*My notes.*<img src=x> North shared note.*Visible within this company.*My tasks.*North task.*Private.*Completed/);
  assert.equal(h.root.nodes("img").length, 0);
  for (const tag of ["button","form","input","textarea"]) assert.equal(h.root.nodes(tag).length, 0, tag);
  assert.equal(h.root.nodes("time")[0].dateTime, stamp);
  assert.deepEqual(h.calls.map(call => call.filters), ["note","task"].map(kind => ({
    company_id:north, employee_id:employee, kind,
  })));
  mounted.destroy();
});

test("switching companies clears both visible lists synchronously and ignores delayed old reads", async () => {
  const pending = Promise.withResolvers();
  const h = fixture({respond:(filters,data) => filters.company_id === north ? pending.promise : {data}});
  const mounted = mountEmployeeCompanyNotebook({...h.options, enabled:true});
  h.choose(south);
  h.fire();
  await settle();
  assert.match(h.root.textContent, /South private note.*South task/);
  pending.resolve({data:records.filter(row => row.company_id === north)});
  await settle();
  assert.doesNotMatch(h.root.textContent, /North/);

  h.choose(north);
  h.fire();
  assert.doesNotMatch(h.root.textContent, /South/);
  mounted.destroy();
  assert.equal(h.root.textContent, "");
  await settle();
  assert.equal(h.root.textContent, "");
  const count = h.calls.length;
  h.fire();
  assert.equal(h.calls.length, count);
});

test("sign-out clears the notebook and separate errors do not block the other list", async () => {
  const h = fixture({locale:"ar", respond:(filters,data) => filters.kind === "note" ? {error:new Error("internal")} : {data}});
  const mounted = mountEmployeeCompanyNotebook({...h.options, enabled:true});
  await settle();
  assert.match(h.root.textContent, /ملاحظاتي ومهامي.*تعذر تحميل ملاحظات الشركة دي.*North task.*مكتملة/);
  assert.doesNotMatch(h.root.textContent, /internal/);
  h.signOut();
  assert.equal(h.root.textContent, "");
  mounted.destroy();
});

test("empty notes and tasks have independent notices", async () => {
  const h = fixture({respond:() => ({data:[]})});
  const mounted = mountEmployeeCompanyNotebook({...h.options, enabled:true});
  await settle();
  assert.match(h.root.textContent, /No notes in this company.*No tasks in this company/);
  mounted.destroy();
});

test("failed notes can be retried without reloading tasks or carrying controls across workspaces",async()=>{
  let failures=1;
  const h=fixture({respond:(filters,data)=>filters.kind==="note"&&failures-->0?{error:new Error("fixture offline")}:{data}});
  const mounted=mountEmployeeCompanyNotebook({...h.options,enabled:true});
  await settle();
  const retry=h.root.nodes("button")[0];
  assert.ok(retry,"a failed notes list has a retry control");
  assert.equal(retry.textContent,"Retry notes");
  assert.match(h.root.textContent,/North task/);
  retry.dispatchEvent(new Event("click"));
  retry.dispatchEvent(new Event("click"));
  await settle();
  assert.match(h.root.textContent,/North shared note/);
  assert.equal(h.calls.filter(c=>c.filters.kind==="task").length,1);
  assert.equal(h.calls.filter(c=>c.filters.kind==="note").length,2);
  h.choose(south);h.fire();await settle();
  const calls=h.calls.length;
  retry.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(h.calls.length,calls);
  assert.match(h.root.textContent,/South private note/);
  assert.doesNotMatch(h.root.textContent,/North shared note/);
  mounted.destroy();
});

test("task status narrows only the verified list, leaves notes alone and resets on company switch", async () => {
  const h = fixture();
  const mounted = mountEmployeeCompanyNotebook({...h.options, enabled:true});
  await settle();
  const [filter] = h.root.nodes("select");
  assert.ok(filter);
  const select = value => {filter.value=value;filter.dispatchEvent(new Event("change"));};
  select("open");
  assert.match(h.root.textContent,/No tasks with this status in the current list/);
  assert.doesNotMatch(h.root.textContent,/North task/);
  assert.match(h.root.textContent,/North shared note/);
  select("completed");
  assert.match(h.root.textContent,/Showing 1 of 1 tasks/);
  assert.match(h.root.textContent,/North task/);
  assert.equal(h.calls.length,2);
  h.choose(south);
  h.fire();
  await settle();
  assert.equal(h.root.nodes("select")[0].value,"all");
  select("all");
  assert.match(h.root.textContent,/South task/);
  assert.doesNotMatch(h.root.textContent,/North/);
  assert.equal(h.calls.length,4);
  mounted.destroy();
});
