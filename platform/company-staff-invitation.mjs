const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function verifiedStaffInvitation(data, { origin, companyId, userId, email }) {
  const row = data?.invitation;
  if (data?.success !== true || data.actor_user_id !== userId || row?.company_id !== companyId ||
      !UUID.test(row?.id ?? "") || row.email !== email || row.invited_role !== "member" ||
      row.team_id !== null || row.status !== "pending" || !(Date.parse(row.expires_at) > Date.now()) ||
      typeof data.invite_url !== "string") return null;
  try {
    const url = new URL(data.invite_url);
    if (url.origin !== origin ||
        !(url.protocol === "https:" || /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin)) ||
        url.username || url.password || url.hash || url.pathname !== "/invite" ||
        !/^\?token=[0-9a-f]{64}$/.test(url.search)) return null;
    return url.href;
  } catch { return null; }
}

/** The URL exists only in this open form. No mail, navigation, cache or automatic retry. */
export function mountStaffInvitation({ windowRef, panel, tr, field, supabase, capture, isCurrent, getBearer }) {
  const doc = windowRef.document;
  const make = tag => doc.createElement(tag);
  const card = make("details"), title = make("summary"), form = make("form"), emailInput = make("input");
  const submit = make("button"), status = make("p"), output = make("input");
  card.className = "card";
  card.setAttribute("data-company-staff-invitation", "");

  emailInput.type = "email";
  emailInput.required = true;
  emailInput.maxLength = 320;
  emailInput.autocomplete = "off";
  submit.type = "submit";
  submit.className = "btn sec";

  output.type = "text";
  output.readOnly = true;
  output.autocomplete = "off";
  output.hidden = true;

  status.setAttribute("role", "status");
  const emailLabel = field(emailInput,"إيميل الموظف","Employee email");
  function localize() {
    title.textContent = tr("دعوة موظف برابط", "Invite employee by link");
    submit.textContent = tr("راجع وأنشئ الرابط", "Review and create link");
    emailLabel.firstChild.nodeValue = tr("إيميل الموظف", "Employee email")+" ";
    output.setAttribute("aria-label", tr("رابط الدعوة", "Invitation link"));
  }
  localize();
  form.append(emailLabel, submit, status, output);
  card.append(title, form);
  panel.append(card);
  let generation = 0;
  // A request may have committed even when closed or its response was lost.
  // Keep a tab-local guard, never a token, against repeating that recipient's write.
  const unresolved = new Set();
  function clear() {
    generation++;
    form.reset();
    output.value = "";
    output.hidden = true;
    status.textContent = "";
    submit.disabled = emailInput.disabled = false;
    card.open = false;
  }
  emailInput.addEventListener("input", () => { output.value = ""; output.hidden = true; });
  card.addEventListener("toggle", () => { if (card.open) localize(); else clear(); });
  windowRef.addEventListener("pagehide", clear);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const scope = capture(), ticket = generation;
    const current = () => card.open && ticket === generation && isCurrent(scope);
    if (!scope || !current() || submit.disabled) return;
    const email = emailInput.value.trim().toLowerCase();
    if (email.length < 5 || email.length > 320 || !EMAIL.test(email)) return;
    const companyId = scope.secure.companyId, origin = windowRef.location.origin;
    const key = JSON.stringify([companyId,email]);
    const unknown = tr("مقدرناش نأكد إنشاء الرابط. راجع الدعوة قبل عمل محاولة تانية.",
      "Link creation was not confirmed. Check the existing invitation before trying again.");
    if (unresolved.has(key)) { status.textContent = unknown; return; }
    const question = tr("إنشاء رابط دعوة موظف للشركة دي؟", "Create an employee invitation for this workspace?");
    if (!windowRef.confirm([question,scope.name,email].join("\n")) || !current()) return;
    output.value = "";
    output.hidden = true;
    submit.disabled = emailInput.disabled = true;
    status.textContent = tr("جارٍ إنشاء الرابط…", "Creating invitation link…");
    try {
      const token = await getBearer(current, scope);
      if (!token || !current()) return;
      unresolved.add(key);
      const {data,error} = await supabase.functions.invoke("company-invitations", {
        headers:{Authorization:"Bearer "+token},
        body:{action:"create_staff_link", company_id:companyId, actor_user_id:scope.userId,
          app_origin:origin, email, role:"member", team_id:null},
      });
      if (!current() || !await getBearer(current, scope) || !current()) return;
      const url = !error && verifiedStaffInvitation(data, {origin,companyId,userId:scope.userId,email});
      if (!url) throw new Error("Invitation not verified.");
      emailInput.value = "";
      output.value = url;
      output.hidden = false;
      status.textContent = tr("الرابط جاهز للنسخ. مفيش رسالة اتبعتت.", "Link ready to copy. No message was sent.");
      // This pending invitation is intentionally not replaced from this form.
    } catch {
      if (current()) status.textContent = unknown;
    } finally {
      if (current()) submit.disabled = emailInput.disabled = false;
    }
  });
  return {clear, localize, destroy(){windowRef.removeEventListener("pagehide", clear);clear();}};
}
