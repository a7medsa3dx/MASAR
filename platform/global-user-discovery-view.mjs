function node(documentRef, tag, value) {
  const item = documentRef.createElement(tag);
  if (value !== undefined) item.textContent = value;
  return item;
}

function labels(locale) {
  return locale === "en"
    ? { title:"Find people", hint:"Search by name or username (3 characters minimum)", placeholder:"Name or username…", searching:"Searching…", short:"Type at least 3 characters.", empty:"No discoverable profiles found.", error:"Search failed. Try again.", profile:"Open profile", request:"Connect", requesting:"Sending request…", requested:"Request sent", requestFailed:"Could not send request" }
    : { title:"البحث عن الأشخاص", hint:"ابحث بالاسم أو اسم المستخدم (3 أحرف على الأقل)", placeholder:"الاسم أو اسم المستخدم…", searching:"جارٍ البحث…", short:"اكتب 3 أحرف على الأقل.", empty:"لم يتم العثور على ملفات شخصية متاحة للبحث.", error:"تعذر البحث. حاول مرة أخرى.", profile:"فتح الملف الشخصي", request:"إرسال طلب تواصل", requesting:"جارٍ إرسال الطلب…", requested:"تم إرسال الطلب", requestFailed:"تعذر إرسال طلب التواصل" };
}

/** Mounts an instant, privacy-filtered people search view. */
export function mountGlobalUserDiscoveryView({
  root, client, connectionClient = null, onProfileOpen = () => {}, onConnectionChange = () => {}, documentRef = globalThis.document, locale = "ar",
} = {}) {
  if (!root || typeof root.replaceChildren !== "function" ||
      !client || typeof client.search !== "function" ||
      !documentRef || typeof documentRef.createElement !== "function" ||
      typeof onProfileOpen !== "function" || typeof onConnectionChange !== "function" ||
      (connectionClient !== null && typeof connectionClient.request !== "function")) {
    throw new TypeError("A root, discovery client and document are required");
  }

  const t = labels(locale);
  const section = node(documentRef, "section");
  section.setAttribute("aria-label", t.title);
  const heading = node(documentRef, "h2", t.title);
  const hint = node(documentRef, "p", t.hint);
  const input = node(documentRef, "input");
  input.type = "search";
  input.placeholder = t.placeholder;
  input.autocomplete = "off";
  input.setAttribute("aria-label", t.placeholder);
  const status = node(documentRef, "p");
  status.setAttribute("role", "status");
  const results = node(documentRef, "ul");
  results.setAttribute("aria-live", "polite");
  section.append(heading, hint, input, status, results);
  root.replaceChildren(section);

  let sequence = 0;
  let destroyed = false;
  const renderUsers = users => {
    results.replaceChildren();
    for (const user of users) {
      const item = node(documentRef, "li");
      const name = node(documentRef, "strong", user.displayName);
      const username = node(documentRef, "span", "@" + user.username);
      item.append(name, username);
      if (user.headline) item.append(node(documentRef, "p", user.headline));
      const open = node(documentRef, "button", t.profile);
      open.type = "button";
      open.addEventListener("click", () => onProfileOpen(user.userId, user));
      item.append(open);
      if (connectionClient) {
        const connect = node(documentRef, "button", t.request);
        connect.type = "button";
        connect.addEventListener("click", async () => {
          connect.disabled = true;
          connect.textContent = t.requesting;
          try {
            const connection = await connectionClient.request(user.userId);
            if (destroyed) return;
            connect.textContent = t.requested;
            onConnectionChange(user.userId, connection);
          } catch {
            if (destroyed) return;
            connect.disabled = false;
            connect.textContent = t.requestFailed;
          }
        });
        item.append(connect);
      }
      results.append(item);
    }
  };

  const search = async () => {
    const current = ++sequence;
    const query = input.value.trim();
    results.replaceChildren();
    if (query.length < 3) {
      status.textContent = query.length ? t.short : "";
      return;
    }
    status.textContent = t.searching;
    try {
      const users = await client.search(query);
      if (destroyed || current !== sequence) return;
      renderUsers(users);
      status.textContent = users.length ? "" : t.empty;
    } catch {
      if (destroyed || current !== sequence) return;
      status.textContent = t.error;
    }
  };
  input.addEventListener("input", search);

  return Object.freeze({
    search,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      sequence++;
      input.removeEventListener("input", search);
      root.replaceChildren();
    },
  });
}
