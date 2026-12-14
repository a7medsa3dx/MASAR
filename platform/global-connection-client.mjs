const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(value, label) {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new TypeError("A valid " + label + " is required");
  }
  return value;
}

/** Authenticated browser adapter for atomic global connection mutations. */
export function createGlobalConnectionClient({ supabase } = {}) {
  if (!supabase?.functions || typeof supabase.functions.invoke !== "function") {
    throw new TypeError("A configured authenticated Supabase client is required");
  }

  async function mutate(action, values) {
    const { data, error } = await supabase.functions.invoke("connection-request", {
      body: { action, ...values },
    });
    if (error) throw new Error(typeof error.message === "string" ? error.message : "Connection request failed");
    if (!data || data.success !== true || !data.connection ||
        typeof data.connection.id !== "string" || !UUID_RE.test(data.connection.id) ||
        typeof data.connection.status !== "string") {
      throw new Error(data?.error || "Connection service returned an invalid response");
    }
    return Object.freeze({
      id: data.connection.id,
      requesterId: data.connection.requester_id,
      recipientId: data.connection.recipient_id,
      status: data.connection.status,
    });
  }

  async function list(view, limit = 30) {
    if (!["incoming", "accepted"].includes(view)) throw new TypeError("A supported connection view is required");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new TypeError("Connection list limit must be between 1 and 50");
    const { data, error } = await supabase.functions.invoke("connection-inbox", {
      body: { view, limit },
    });
    if (error) throw new Error(typeof error.message === "string" ? error.message : "Connection inbox failed");
    if (!data || data.success !== true || data.view !== view || !Array.isArray(data.items)) {
      throw new Error(data?.error || "Connection inbox returned an invalid response");
    }
    const items = data.items.map((item) => {
      const person = item?.person;
      const expectedStatus = view === "incoming" ? "pending" : "accepted";
      if (!item || typeof item.id !== "string" || !UUID_RE.test(item.id) ||
          item.status !== expectedStatus || !person ||
          typeof person.id !== "string" || !UUID_RE.test(person.id) ||
          typeof person.username !== "string" || typeof person.full_name !== "string") {
        throw new Error("Connection inbox returned an invalid item");
      }
      return Object.freeze({
        id: item.id,
        status: item.status,
        createdAt: item.created_at,
        updatedAt: item.updated_at,
        person: Object.freeze({
          id: person.id,
          username: person.username,
          fullName: person.full_name,
          headline: typeof person.headline === "string" ? person.headline : null,
        }),
      });
    });
    return Object.freeze(items);
  }

  return Object.freeze({
    listIncoming(limit) { return list("incoming", limit); },
    listAccepted(limit) { return list("accepted", limit); },
    async request(recipientId) {
      return mutate("request", { recipient_id: requireUuid(recipientId, "recipient ID") });
    },
    async accept(connectionId) {
      return mutate("accept", { connection_id: requireUuid(connectionId, "connection ID") });
    },
    async decline(connectionId) {
      return mutate("decline", { connection_id: requireUuid(connectionId, "connection ID") });
    },
    async cancel(connectionId) {
      return mutate("cancel", { connection_id: requireUuid(connectionId, "connection ID") });
    },
  });
}
