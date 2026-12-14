function element(documentRef, tag, value) {
  const item = documentRef.createElement(tag);
  if (value !== undefined) item.textContent = value;
  return item;
}

function labels(locale) {
  return locale === "en"
    ? {
        title: "Connections", incoming: "Requests", accepted: "Connected",
        loading: "Loading…", emptyIncoming: "No incoming requests.",
        emptyAccepted: "No accepted connections yet.", failed: "Unable to load connections.",
        accept: "Accept", decline: "Decline", opening: "Opening…", chat: "Message",
        acceptedNotice: "Connection accepted.", declinedNotice: "Request declined.",
      }
    : {
        title: "طلبات التواصل", incoming: "الطلبات الواردة", accepted: "جهات التواصل",
        loading: "جارٍ التحميل…", emptyIncoming: "لا توجد طلبات تواصل واردة.",
        emptyAccepted: "لا توجد اتصالات مقبولة حتى الآن.", failed: "تعذر تحميل جهات التواصل.",
        accept: "قبول", decline: "رفض", opening: "جارٍ الفتح…", chat: "مراسلة",
        acceptedNotice: "تم قبول طلب التواصل.", declinedNotice: "تم رفض الطلب.",
      };
}

/** Mounts the authenticated user's incoming request and accepted-connection lists. */
export function mountGlobalConnectionInboxView({
  root,
  client,
  onOpenConversation = () => {},
  onProfileOpen = () => {},
  documentRef = globalThis.document,
  locale = "ar",
} = {}) {
  if (!root || typeof root.replaceChildren !== "function" ||
      !client || typeof client.listIncoming !== "function" ||
      typeof client.listAccepted !== "function" ||
      typeof client.accept !== "function" || typeof client.decline !== "function" ||
      typeof onOpenConversation !== "function" || typeof onProfileOpen !== "function" ||
      !documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A root, connection client and document are required");
  }

  const t = labels(locale);
  const section = element(documentRef, "section");
  section.setAttribute("aria-label", t.title);
  const heading = element(documentRef, "h2", t.title);
  const tabs = element(documentRef, "div");
  const incomingTab = element(documentRef, "button", t.incoming);
  const acceptedTab = element(documentRef, "button", t.accepted);
  incomingTab.type = acceptedTab.type = "button";
  incomingTab.setAttribute("aria-pressed", "true");
  acceptedTab.setAttribute("aria-pressed", "false");
  tabs.append(incomingTab, acceptedTab);
  const status = element(documentRef, "p");
  status.setAttribute("role", "status");
  const list = element(documentRef, "ul");
  list.setAttribute("aria-live", "polite");
  section.append(heading, tabs, status, list);
  root.replaceChildren(section);

  let activeView = "incoming";
  let sequence = 0;
  let destroyed = false;
  const setTabState = () => {
    incomingTab.setAttribute("aria-pressed", String(activeView === "incoming"));
    acceptedTab.setAttribute("aria-pressed", String(activeView === "accepted"));
  };

  const renderItems = (items) => {
    list.replaceChildren();
    for (const connection of items) {
      const item = element(documentRef, "li");
      const person = connection.person;
      const profile = element(documentRef, "button", person.fullName || person.username);
      profile.type = "button";
      profile.addEventListener("click", () => onProfileOpen(person.id));
      const username = element(documentRef, "span", "@" + person.username);
      item.append(profile, username);
      if (person.headline) item.append(element(documentRef, "p", person.headline));

      if (activeView === "incoming") {
        const accept = element(documentRef, "button", t.accept);
        const decline = element(documentRef, "button", t.decline);
        accept.type = decline.type = "button";
        accept.addEventListener("click", async () => {
          accept.disabled = decline.disabled = true;
          try {
            await client.accept(connection.id);
            if (destroyed) return;
            status.textContent = t.acceptedNotice;
            await load("incoming");
          } catch {
            if (!destroyed) {
              accept.disabled = decline.disabled = false;
              status.textContent = t.failed;
            }
          }
        });
        decline.addEventListener("click", async () => {
          accept.disabled = decline.disabled = true;
          try {
            await client.decline(connection.id);
            if (destroyed) return;
            status.textContent = t.declinedNotice;
            await load("incoming");
          } catch {
            if (!destroyed) {
              accept.disabled = decline.disabled = false;
              status.textContent = t.failed;
            }
          }
        });
        item.append(accept, decline);
      } else {
        const chat = element(documentRef, "button", t.chat);
        chat.type = "button";
        chat.addEventListener("click", () => onOpenConversation(connection.id, person.id));
        item.append(chat);
      }
      list.append(item);
    }
  };

  async function load(view = activeView) {
    activeView = view;
    setTabState();
    const current = ++sequence;
    list.replaceChildren();
    status.textContent = t.loading;
    try {
      const items = view === "incoming"
        ? await client.listIncoming()
        : await client.listAccepted();
      if (destroyed || current !== sequence) return;
      renderItems(items);
      status.textContent = items.length ? "" : (view === "incoming" ? t.emptyIncoming : t.emptyAccepted);
    } catch {
      if (destroyed || current !== sequence) return;
      status.textContent = t.failed;
    }
  }

  const onIncoming = () => { void load("incoming"); };
  const onAccepted = () => { void load("accepted"); };
  incomingTab.addEventListener("click", onIncoming);
  acceptedTab.addEventListener("click", onAccepted);
  void load();

  return Object.freeze({
    refresh: () => load(activeView),
    showIncoming: () => load("incoming"),
    showAccepted: () => load("accepted"),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      sequence++;
      incomingTab.removeEventListener("click", onIncoming);
      acceptedTab.removeEventListener("click", onAccepted);
      root.replaceChildren();
    },
  });
}
