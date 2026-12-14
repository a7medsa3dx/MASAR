const MESSAGE_PAGE_SIZE = 30;

function compareMessages(a, b) {
  const time = String(a.created_at).localeCompare(String(b.created_at));
  return time || String(a.id).localeCompare(String(b.id));
}

function normalizePage(result) {
  if (!result || !Array.isArray(result.messages) || typeof result.has_more !== "boolean") {
    throw new TypeError("Invalid conversation page");
  }
  for (const message of result.messages) {
    if (!message || typeof message.id !== "string" ||
        typeof message.sender_id !== "string" ||
        typeof message.body !== "string" ||
        typeof message.created_at !== "string" ||
        !Number.isFinite(Date.parse(message.created_at))) {
      throw new TypeError("Conversation contains an invalid message");
    }
  }
  return result.messages;
}

function mergeMessages(current, incoming) {
  const byId = new Map(current.map(message => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(compareMessages);
}

/**
 * Stateful, UI-framework-neutral controller for an accepted connection chat.
 * The caller owns rendering; this module owns pagination, deduplication and
 * concurrent-load protection. It never accepts or forwards an actor ID.
 */
export function createConnectionConversationController({
  client,
  connectionId,
  pageSize = MESSAGE_PAGE_SIZE,
  onChange = () => {},
} = {}) {
  if (!client || typeof client.readMessages !== "function" ||
      typeof client.sendMessage !== "function") {
    throw new TypeError("A connection messaging client is required");
  }
  if (typeof connectionId !== "string" || !connectionId.trim()) {
    throw new TypeError("A connection ID is required");
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
    throw new RangeError("Page size must be between 1 and 50");
  }

  let messages = [];
  let hasMore = true;
  let loading = false;
  let sending = false;
  let destroyed = false;
  let generation = 0;
  const subscribers = new Set();

  const snapshot = () => Object.freeze({
    messages: messages.slice(),
    hasMore,
    loading,
    sending,
  });
  const publish = () => {
    if (destroyed) return;
    const state = snapshot();
    onChange(state);
    for (const subscriber of subscribers) subscriber(state);
  };

  async function loadInitial() {
    if (destroyed || loading || sending) return snapshot();
    const requestGeneration = ++generation;
    loading = true;
    publish();
    try {
      const result = await client.readMessages({ connectionId, limit: pageSize });
      if (destroyed || requestGeneration !== generation) return snapshot();
      const incoming = normalizePage(result);
      messages = mergeMessages(messages, incoming);
      hasMore = result.has_more;
      return snapshot();
    } finally {
      if (!destroyed && requestGeneration === generation) {
        loading = false;
        publish();
      }
    }
  }

  async function refreshLatest() {
    // Re-fetch from the newest edge without discarding already loaded history.
    return loadInitial();
  }

  async function loadOlder() {
    if (destroyed || loading || sending || !hasMore || messages.length === 0) return snapshot();
    const oldest = messages[0];
    loading = true;
    publish();
    try {
      const result = await client.readMessages({
        connectionId,
        beforeCreatedAt: oldest.created_at,
        beforeMessageId: oldest.id,
        limit: pageSize,
      });
      if (destroyed) return snapshot();
      const incoming = normalizePage(result);
      messages = mergeMessages(messages, incoming);
      hasMore = result.has_more;
      return snapshot();
    } finally {
      if (!destroyed) {
        loading = false;
        publish();
      }
    }
  }

  async function sendMessage(message) {
    if (destroyed) throw new Error("Conversation controller is closed");
    if (sending) throw new Error("A message is already being sent");
    if (loading) throw new Error("Conversation is loading");
    sending = true;
    publish();
    try {
      const result = await client.sendMessage({ connectionId, message });
      if (!destroyed) {
        // Re-read the newest page so the UI only displays server-confirmed rows.
        const latest = await client.readMessages({ connectionId, limit: pageSize });
        if (!destroyed) {
          messages = mergeMessages(messages, normalizePage(latest));
          hasMore = latest.has_more || hasMore;
        }
      }
      return result;
    } finally {
      if (!destroyed) {
        sending = false;
        publish();
      }
    }
  }

  return Object.freeze({
    snapshot,
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("A listener is required");
      if (destroyed) return () => {};
      subscribers.add(listener);
      listener(snapshot());
      return () => subscribers.delete(listener);
    },
    loadInitial,
    refreshLatest,
    loadOlder,
    sendMessage,
    destroy() {
      destroyed = true;
      generation++;
      subscribers.clear();
    },
  });
}
