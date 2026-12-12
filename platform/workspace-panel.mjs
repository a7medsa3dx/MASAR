export const modules = {
  attendance: "الحضور والانصراف",
  leaves: "الإجازات",
  sales: "المبيعات",
  targets: "التارجت",
  commissions: "العمولات",
  customers: "العملاء",
  reports: "التقارير اليومية",
  campaigns: "الحملات",
  tasks: "المهام والمذكرات",
  contracts: "العقود والرواتب",
  deductions: "الخصومات والمكافآت",
  chat: "المراسلات",
  ratings: "التقييم",
};
const roles = { member: "موظف", team_leader: "قائد فريق", manager: "مدير" };
const actions = {
  read: "عرض",
  add: "إضافة",
  edit: "تعديل",
  delete: "حذف",
  approve: "اعتماد",
};
const types = {
  text: "نص قصير",
  long: "نص طويل",
  number: "رقم",
  amount: "مبلغ",
  date: "تاريخ",
  time: "وقت",
  select: "قائمة",
  multi: "اختيار متعدد",
  boolean: "نعم / لا",
  attachment: "مرفق",
};
export function readValue(type, input) {
  if (type === "multi")
    return Array.from(input.selectedOptions, (o) => o.value);
  if (input.value === "") return undefined;
  if (type === "boolean") return input.value === "yes";
  return ["amount", "number"].includes(type)
    ? Number(input.value)
    : input.value;
}
export function mountWorkspaces({
  root,
  supabase,
  userId,
  isCurrent,
  onSelect,
}) {
  let revision = 0,
    closed = false,
    active = false;
  function el(tag, text = "") {
    const n = root.ownerDocument.createElement(tag);
    n.textContent = text;
    return n;
  }
  const nav = el("nav"),
    body = el("section"),
    status = el("p");
  status.setAttribute("role", "status");
  root.replaceChildren(nav, status, body);
  function begin(selected) {
    active = selected;
    onSelect(active);
    body.replaceChildren();
    status.textContent = "";
    const key = ++revision;
    return () => !closed && isCurrent() && key === revision;
  }
  async function rpc(name, args, current) {
    if (
      !current() ||
      (await supabase.auth.getSession()).data.session?.user.id !== userId ||
      !current()
    )
      throw Error();
    const result = await supabase.rpc(name, args);
    if (
      !current() ||
      result.error ||
      (await supabase.auth.getSession()).data.session?.user.id !== userId ||
      !current()
    )
      throw Error();
    return result.data;
  }
  async function run(target, fn) {
    target.disabled = true;
    try {
      await fn();
    } catch {
      if (target.isConnected)
        status.textContent =
          "تعذّر إتمام العملية. راجع البيانات والصلاحيات ثم حدّث المساحة.";
    } finally {
      target.disabled = false;
    }
  }
  function button(parent, label, fn) {
    const b = el("button", label);
    b.type = "button";
    parent.append(b);
    b.onclick = () => run(b, fn);
    return b;
  }
  function form(parent, title, save) {
    const f = el("form"),
      submit = el("button", title);
    submit.type = "submit";
    f.append(submit);
    parent.append(f);
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!submit.disabled) run(submit, save);
    };
    return f;
  }
  function input(f, label, type = "text", value = "", required = true) {
    const l = el("label", label),
      n = el(
        typeof type === "object"
          ? "select"
          : type === "long"
            ? "textarea"
            : "input",
      );
    if (typeof type === "object") {
      n.append(new Option("—", ""));
      for (const [k, v] of Object.entries(type)) n.append(new Option(v, k));
    } else if (type !== "long") n.type = type;
    if (type === "checkbox") {
      n.checked = !!value;
      n.required = false;
    } else {
      n.value = value ?? "";
      n.required = required;
    }
    l.append(n);
    f.insertBefore(l, f.lastElementChild);
    return n;
  }
  function checks(f, labels, initial = []) {
    const boxes = Object.entries(labels).map(([k, v]) => [
      k,
      input(f, v, "checkbox", initial.includes(k)),
    ]);
    return () => boxes.filter(([, n]) => n.checked).map(([k]) => k);
  }
  function section(parent, title) {
    const d = el("details");
    d.append(el("summary", title));
    parent.append(d);
    return d;
  }
  function profile(parent, current, c, p = {}) {
    const f = form(parent, c ? "حفظ الملف" : "إنشاء الشركة", async () => {
      const data = Object.fromEntries(
        Object.entries(nodes).map(([k, n]) => [k, n.value]),
      );
      if (c) {
        await rpc("workspace_setup", { c, op: "profile", data }, current);
        await refresh(c);
      } else {
        data.modules = selection();
        const id = await rpc("onboard_workspace", { data }, current);
        await refresh(id);
      }
    });
    const nodes = {};
    for (const [k, v] of Object.entries({
      name: "اسم الشركة",
      ...(!c ? { slug: "رمز الشركة بالإنجليزية" } : {}),
      activity: "النشاط",
      country: "الدولة",
      timezone: "المنطقة الزمنية",
      currency: "العملة (ISO)",
      logo: "رابط الشعار HTTPS",
      bio: "نبذة",
    }))
      nodes[k] = input(
        f,
        v,
        k === "logo" ? "url" : "text",
        p[k] ?? (k === "timezone" ? "UTC" : ""),
        !["logo", "bio"].includes(k),
      );
    nodes.currency.pattern = "[A-Z]{3}";
    if (nodes.slug) nodes.slug.pattern = "[a-z0-9][a-z0-9\\-]{1,62}";
    const selection = !c && checks(f, modules);
  }
  async function refresh(id) {
    const current = begin(false);
    nav.replaceChildren();
    button(nav, "حسابي الشخصي", () => begin(false));
    button(nav, "شركة جديدة", () => profile(body, begin(true)));
    button(nav, "تحديث العضويات", () => refresh());
    const list = await rpc("workspace_list", {}, current);
    if (!current()) return;
    for (const w of list ?? [])
      button(nav, w.name + " · " + (roles[w.role] ?? w.role), () => open(w));
    const target = list?.find((w) => w.id === id);
    if (target) await open(target);
  }
  async function open(w, m) {
    const current = begin(true),
      c = w.id;
    try {
      const ctx = await rpc("workspace_context", { c }, current);
      if (!current()) return;
      body.append(el("h2", w.name));
      if (!ctx.profile) {
        body.append(el("p", "استخدم واجهة الشركة الحالية لهذه العضوية."));
        return;
      }
      body.append(el("p", ctx.profile.bio ?? ""));
      const systems = Object.fromEntries(
        (ctx.modules ?? []).map((k) => [k, modules[k]]),
      );
      if (ctx.employees) systems.employees = "الموظفون";
      const side = el("aside");
      body.append(side);
      button(side, "الرئيسية", () => open(w));
      for (const [key, label] of Object.entries(systems))
        button(side, label, () => open(w, key));
      const save = async (name, args) => {
        await rpc(name, args, current);
        if (current()) await open(w, m);
      };
      if (m && systems[m]) {
        const scope = { company: c, system_key: m };
        const schema = await rpc("workspace_form", scope, current);
        if (current())
          renderForm(schema, scope, ctx.admin, save, systems[m], current);
        return;
      }
      for (const t of ctx.teams ?? [])
        body.append(
          el(
            "p",
            t.department +
              " / " +
              t.name +
              " · " +
              (t.users ?? [])
                .map(
                  (id) => ctx.members?.find((x) => x.id === id)?.name ?? "أنت",
                )
                .join("، "),
          ),
        );
      if (!ctx.admin) return;
      profile(section(body, "ملف الشركة"), current, c, ctx.profile);
      const settings = section(body, "الأنظمة");
      for (const [key, label] of Object.entries(modules))
        button(settings, (systems[key] ? "تعطيل " : "تفعيل ") + label, () =>
          save("set_company_module", {
            p_company_id: c,
            p_module: key,
            p_enabled: !systems[key],
          }),
        );
      const org = section(body, "الإدارات والفرق");
      const setup = (op, data) => save("workspace_setup", { c, op, data });
      const dep = form(org, "إضافة إدارة", () =>
          setup("department", { name: dn.value }),
        ),
        dn = input(dep, "الإدارة");
      const options = (rows) =>
        Object.fromEntries((rows ?? []).map((x) => [x.id, x.name]));
      const team = form(org, "إضافة فريق", () =>
          setup("team", { department: unit.value, name: tn.value }),
        ),
        unit = input(team, "الإدارة", options(ctx.departments)),
        tn = input(team, "الفريق");
      const assign = form(org, "حفظ التوزيع", () =>
        setup(mode.value, {
          user: person.value,
          team: group.value,
          title: title.value,
        }),
      );
      const person = input(
          assign,
          "الموظف",
          options(
            ctx.members?.filter((x) =>
              ["member", "team_leader"].includes(x.role),
            ),
          ),
        ),
        group = input(assign, "الفريق", options(ctx.teams)),
        title = input(assign, "المسمى الوظيفي", "text", "", false),
        mode = input(
          assign,
          "الإجراء",
          { assign: "إضافة", remove: "إزالة" },
          "assign",
        );
      const perms = section(body, "صلاحيات الأدوار");
      for (const [k, label] of Object.entries(systems)) {
        const unit = section(perms, label);
        for (const [role, name] of Object.entries(roles)) {
          const f = form(unit, "حفظ صلاحيات " + name, () =>
            setup("rule", { module: k, role, actions: chosen() }),
          );
          const chosen = checks(
            f,
            actions,
            ctx.rules?.find((x) => x.module === k && x.actor_role === role)
              ?.actions,
          );
        }
      }
    } catch {
      if (current()) status.textContent = "تعذّر فتح المساحة. حدّث العضويات.";
    }
  }
  function renderForm(schema, scope, admin, save, label, current) {
    const fields = schema.fields ?? [],
      expected = schema.version;
    body.append(el("h3", label + " · النماذج المخصصة"));
    if (admin) {
      const config = section(body, "تخصيص النموذج والاعتماد");
      const editors = [];
      const f = form(config, "حفظ إصدار جديد", () =>
        save("define_workspace_form", {
          ...scope,
          expected,
          fields: editors.map((read) => read()),
          steps: flow.value === "direct" ? [] : flow.value.split(","),
          resubmit: again.checked,
        }),
      );
      const flow = input(
        f,
        "مسار الاعتماد",
        {
          direct: "تسجيل مباشر",
          manager: "المدير",
          "team_leader,manager": "قائد الفريق ثم المدير",
        },
        schema.steps?.join(",") || "direct",
      );
      const again = input(
        f,
        "السماح بإعادة الإرسال",
        "checkbox",
        schema.resubmit,
      );
      function editor(x = {}) {
        const box = el("fieldset");
        box.append(el("legend", x.label ?? "حقل جديد"), el("hr"));
        f.insertBefore(box, f.lastElementChild);
        const key = input(box, "المفتاح بالإنجليزية", "text", x.key),
          name = input(box, "اسم الحقل", "text", x.label),
          type = input(box, "النوع", types, x.type ?? "text");
        key.readOnly = !!x.key;
        type.disabled = !!x.key;
        const order = input(
            box,
            "الترتيب",
            "number",
            x.order ?? editors.length,
          ),
          required = input(box, "إجباري", "checkbox", x.required),
          active = input(box, "مفعّل", "checkbox", x.active ?? true);
        const choices = input(
          box,
          "الخيارات مفصولة بفاصلة",
          "text",
          x.options?.join(","),
          false,
        );
        const min = input(
            box,
            "الحد الأدنى للرقم أو الطول",
            "number",
            x.min,
            false,
          ),
          max = input(box, "الحد الأقصى", "number", x.max, false);
        min.step = max.step = "any";
        box.insertBefore(el("strong", "عرض"), box.lastChild);
        const view = checks(box, roles, x.view);
        box.insertBefore(el("strong", "تعديل"), box.lastChild);
        const edit = checks(box, roles, x.edit);
        editors.push(() => ({
          key: key.value,
          label: name.value,
          type: type.value,
          order: +order.value,
          required: required.checked,
          active: active.checked,
          options: choices.value
            .split(/[,،]/)
            .map((s) => s.trim())
            .filter(Boolean),
          min: readValue("number", min),
          max: readValue("number", max),
          view: view(),
          edit: edit(),
        }));
      }
      fields.forEach(editor);
      button(config, "إضافة حقل", () => editor());
    }
    if (!expected) {
      body.append(el("p", "لم يُعدّ نموذج لهذا النظام بعد."));
      return;
    }
    function send(action, item) {
      const token = crypto.randomUUID();
      return (payload = {}, reason = null) =>
        save("workspace_action", {
          ...scope,
          action,
          item: item?.id ?? null,
          expected: item?.revision ?? expected,
          token,
          payload,
          reason,
        });
    }
    function entry(parent, item) {
      const nodes = [],
        submit = send(
          !item ? "submit" : item.state === "rejected" ? "resubmit" : "edit",
          item,
        );
      const f = form(parent, item ? "إعادة الحفظ" : "تسجيل", async () => {
        const values = {};
        for (const [x, n] of nodes) {
          if (x.type === "attachment") {
            const file = n.files[0];
            if (!file) continue;
            const path = await rpc(
              "workspace_upload",
              { ...scope, field_key: x.key },
              current,
            );
            const result = await supabase.storage
              .from("workspace-forms")
              .upload(path, file, { upsert: false });
            if (result.error || !current()) throw Error();
            values[x.key] = path.split("/")[1];
            continue;
          }
          const v = readValue(x.type, n);
          if (v !== undefined && (!Array.isArray(v) || v.length))
            values[x.key] = v;
        }
        return submit(values);
      });
      for (const x of fields.filter((x) => x.active && x.editable)) {
        let type = x.type,
          v = item?.values?.[x.key] ?? "";
        if (type === "boolean") {
          type = { yes: "نعم", no: "لا" };
          v = v === "" ? "" : v ? "yes" : "no";
        }
        if (["select", "multi"].includes(type))
          type = Object.fromEntries(x.options.map((o) => [o, o]));
        if (type === "amount") type = "number";
        if (type === "attachment") type = "file";
        const n = input(
          f,
          x.label,
          type,
          type === "file" ? "" : v,
          x.required && !(type === "file" && v),
        );
        if (type === "file") n.accept = "application/pdf,image/jpeg,image/png";
        if (type === "number") n.step = x.type === "amount" ? "0.01" : "any";
        if (x.type === "multi") {
          n.multiple = true;
          n.options[0].remove();
          for (const opt of n.options)
            opt.selected = Array.isArray(v) && v.includes(opt.value);
        }
        nodes.push([x, n]);
      }
    }
    if (schema.actions.includes("add")) entry(body);
    for (const item of schema.items ?? []) {
      const row = section(body, item.state + " · " + item.id.slice(0, 8));
      for (const [k, v] of Object.entries(item.values ?? {}))
        row.append(
          el(
            "p",
            (fields.find((x) => x.key === k)?.label ?? k) + " · " + (v ?? ""),
          ),
        );
      for (const x of fields.filter(
        (x) => x.type === "attachment" && item.values?.[x.key],
      )) {
        button(row, "تنزيل " + x.label, async () => {
          const { data, error } = await supabase.storage
            .from("workspace-forms")
            .download(scope.company + "/" + item.values[x.key]);
          if (error || !current()) throw Error();
          const a = el("a");
          a.href = URL.createObjectURL(data);
          a.download = "attachment";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        });
      }
      for (const e of item.history)
        row.append(el("p", [e.action, e.actor, e.at, e.reason].join(" ")));
      if (item.review) {
        const approve = send("approve", item),
          reject = send("reject", item);
        button(row, "اعتماد", () => approve());
        const f = form(row, "رفض", () => reject({}, reason.value)),
          reason = input(f, "السبب");
      }
      if (
        item.author === userId &&
        item.version === expected &&
        schema.actions.includes("edit") &&
        (item.state === "pending" ||
          (item.state === "approved" && !schema.steps.length) ||
          (item.state === "rejected" && schema.resubmit))
      )
        entry(row, item);
      if (
        (admin || item.author === userId) &&
        schema.actions.includes("delete")
      ) {
        const remove = send("delete", item);
        button(row, "حذف", () => {
          if (confirm("تأكيد الحذف؟")) return remove();
        });
      }
    }
  }
  refresh().catch(() => {
    if (!closed && revision === 1) status.textContent = "تعذر تحميل العضويات.";
  });
  return {
    refresh,
    get active() {
      return active;
    },
    destroy() {
      closed = true;
      revision++;
      root.replaceChildren();
    },
  };
}
