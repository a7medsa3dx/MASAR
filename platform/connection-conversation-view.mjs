const ELEMENTS = Object.freeze({
  section: "section",
  heading: "h2",
  list: "ol",
  item: "li",
  form: "form",
  textarea: "textarea",
  button: "button",
  status: "p",
});

function element(documentRef, tag, text) {
  const node = documentRef.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Minimal accessible DOM view for a connection conversation.
 * Uses textContent exclusively for untrusted message bodies.
 */
export function mountConnectionConversationView({
  root,
  controller,
  documentRef = globalThis.document,
  locale = "ar",
} = {}) {
  if (!root || typeof root.replaceChildren !== "function") {
    throw new TypeError("A conversation root element is required");
  }
  if (!controller || typeof controller.snapshot !== "function" ||
      typeof controller.loadInitial !== "function" ||
      typeof controller.loadOlder !== "function" ||
      typeof controller.sendMessage !== "function") {
    throw new TypeError("A conversation controller is required");
  }
  if (!documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A DOM document is required");
  }

  const english = locale === "en";
  const labels = english
    ? { title:"Conversation", older:"Load older messages", placeholder:"Write a message…", send:"Send", loading:"Loading…", sending:"Sending…", empty:"No messages yet", failed:"Could not load conversation", sendFailed:"Could not send message" }
    : { title:"المحادثة", older:"تحميل رسائل أقدم", placeholder:"اكتب رسالة…", send:"إرسال", loading:"جاري التحميل…", sending:"جاري الإرسال…", empty:"لا توجد رسائل بعد", failed:"تعذر تحميل المحادثة", sendFailed:"تعذر إرسال الرسالة" };

  const section = element(documentRef, ELEMENTS.section);
  section.setAttribute("aria-label", labels.title);
  const heading = element(documentRef, ELEMENTS.heading, labels.title);
  const older = element(documentRef, ELEMENTS.button, labels.older);
  older.type = "button";
  const list = element(documentRef, ELEMENTS.list);
  const status = element(documentRef, ELEMENTS.status);
  status.setAttribute("role", "status");
  const form = element(documentRef, ELEMENTS.form);
  const input = element(documentRef, ELEMENTS.textarea);
  input.maxLength = 5000;
  input.required = true;
  input.setAttribute("aria-label", labels.placeholder);
  input.placeholder = labels.placeholder;
  const send = element(documentRef, ELEMENTS.button, labels.send);
  send.type = "submit";
  form.append(input, send);
  section.append(heading, older, list, status, form);
  root.replaceChildren(section);

  let destroyed = false;
  let busy = false;
  let errorMessage = "";

  function render() {
    if (destroyed) return;
    const state = controller.snapshot();
    list.replaceChildren();
    for (const message of state.messages) {
      const item = element(documentRef, ELEMENTS.item);
      item.dataset.messageId = message.id;
      const body = element(documentRef, "p", message.body);
      const time = element(documentRef, "time", new Date(message.created_at).toLocaleString(english ? "en-US" : "ar-EG"));
      time.dateTime = message.created_at;
      item.append(body, time);
      list.append(item);
    }
    if (!state.messages.length) list.append(element(documentRef, ELEMENTS.item, labels.empty));
    older.hidden = !state.hasMore;
    older.disabled = state.loading || busy;
    send.disabled = state.sending || busy;
    input.disabled = state.sending || busy;
    status.textContent = state.loading ? labels.loading : state.sending ? labels.sending : errorMessage;
  }

  async function loadOlder() {
    if (busy || destroyed) return;
    busy = true;
    render();
    try {
      await controller.loadOlder();
      errorMessage = "";
    } catch (_) {
      errorMessage = labels.failed;
    } finally {
      busy = false;
      render();
    }
  }

  async function submit(event) {
    event.preventDefault();
    const body = input.value;
    if (!body.trim() || busy || destroyed) return;
    busy = true;
    render();
    try {
      await controller.sendMessage(body);
      input.value = "";
      errorMessage = "";
    } catch (_) {
      errorMessage = labels.sendFailed;
    } finally {
      busy = false;
      render();
    }
  }

  older.addEventListener("click", loadOlder);
  form.addEventListener("submit", submit);
  render();
  controller.loadInitial().then(() => {
    errorMessage = "";
    render();
  }).catch(() => {
    if (!destroyed) {
      errorMessage = labels.failed;
      render();
    }
  });

  return Object.freeze({
    render,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      older.removeEventListener("click", loadOlder);
      form.removeEventListener("submit", submit);
      root.replaceChildren();
    },
  });
}
