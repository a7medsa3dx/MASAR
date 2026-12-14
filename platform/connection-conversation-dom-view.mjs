function element(documentRef, tag, text) {
  const node = documentRef.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function labels(locale) {
  return locale === "en"
    ? { title: "Conversation", refresh: "Refresh messages", older: "Load older messages", placeholder: "Write a message…", send: "Send", loading: "Loading…", empty: "No messages yet.", failed: "Unable to complete this action." }
    : { title: "المحادثة", refresh: "تحديث الرسائل", older: "تحميل رسائل أقدم", placeholder: "اكتب رسالة…", send: "إرسال", loading: "جارٍ التحميل…", empty: "لا توجد رسائل بعد.", failed: "تعذر تنفيذ العملية." };
}

/**
 * Mounts a small accessible view for an already-authorized accepted connection.
 * Authorization remains server-side; message bodies are always rendered as text.
 */
export function mountConnectionConversationView({
  root,
  controller,
  documentRef = globalThis.document,
  locale = "ar",
} = {}) {
  if (!root || typeof root.replaceChildren !== "function" ||
      !controller || typeof controller.snapshot !== "function" ||
      typeof controller.loadInitial !== "function" ||
      typeof controller.loadOlder !== "function" ||
      typeof controller.refreshLatest !== "function" ||
      typeof controller.sendMessage !== "function") {
    throw new TypeError("A root element and conversation controller are required");
  }
  if (!documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A document implementation is required");
  }

  const t = labels(locale);
  const section = element(documentRef, "section");
  section.setAttribute("aria-label", t.title);
  const heading = element(documentRef, "h2", t.title);
  const refresh = element(documentRef, "button", t.refresh);
  refresh.type = "button";
  const older = element(documentRef, "button", t.older);
  older.type = "button";
  const list = element(documentRef, "ol");
  list.setAttribute("aria-live", "polite");
  const status = element(documentRef, "p");
  status.setAttribute("role", "status");
  const input = element(documentRef, "textarea");
  input.placeholder = t.placeholder;
  input.maxLength = 5000;
  input.setAttribute("aria-label", t.placeholder);
  const send = element(documentRef, "button", t.send);
  send.type = "button";
  section.append(heading, refresh, older, list, status, input, send);
  root.replaceChildren(section);

  let destroyed = false;
  let actionError = "";
  let latestState = controller.snapshot();
  const render = state => {
    latestState = state;
    if (destroyed) return;
    list.replaceChildren();
    for (const message of state.messages) {
      const item = element(documentRef, "li");
      const body = element(documentRef, "p", message.body);
      const time = element(documentRef, "time", message.created_at);
      time.dateTime = message.created_at;
      item.append(body, time);
      list.append(item);
    }
    if (state.loading || state.sending) status.textContent = t.loading;
    else if (actionError) status.textContent = actionError;
    else if (!state.messages.length) status.textContent = t.empty;
    else status.textContent = "";
    refresh.disabled = state.loading || state.sending;
    older.disabled = state.loading || state.sending || !state.hasMore || state.messages.length === 0;
    send.disabled = state.loading || state.sending || !input.value.trim();
  };
  const onInput = () => { send.disabled = latestState.loading || latestState.sending || !input.value.trim(); };
  const onRefresh = async () => {
    try { actionError = ""; await controller.refreshLatest(); }
    catch { if (!destroyed) { actionError = t.failed; render(controller.snapshot()); } }
  };
  const onOlder = async () => {
    try { actionError = ""; await controller.loadOlder(); }
    catch { if (!destroyed) { actionError = t.failed; render(controller.snapshot()); } }
  };
  const onSend = async () => {
    const message = input.value;
    if (!message.trim() || send.disabled) return;
    try {
      actionError = "";
      await controller.sendMessage(message);
      if (!destroyed) input.value = "";
    } catch {
      if (!destroyed) actionError = t.failed;
    }
    if (!destroyed) render(controller.snapshot());
  };
  refresh.addEventListener("click", onRefresh);
  older.addEventListener("click", onOlder);
  input.addEventListener("input", onInput);
  send.addEventListener("click", onSend);
  const unsubscribe = controller.subscribe?.(render);
  render(controller.snapshot());
  Promise.resolve(controller.loadInitial()).catch(() => {
    if (!destroyed) { actionError = t.failed; render(controller.snapshot()); }
  });

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      refresh.removeEventListener("click", onRefresh);
      older.removeEventListener("click", onOlder);
      input.removeEventListener("input", onInput);
      send.removeEventListener("click", onSend);
      if (typeof unsubscribe === "function") unsubscribe();
      root.replaceChildren();
    },
  });
}
