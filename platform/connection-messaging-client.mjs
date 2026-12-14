const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function requireConnectionId(value) {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new TypeError("A valid connection ID is required");
  }
  return value;
}

function requireCursor(beforeCreatedAt, beforeMessageId) {
  if (beforeCreatedAt == null && beforeMessageId == null) return;
  if (typeof beforeCreatedAt !== "string" ||
      !TIMESTAMP_RE.test(beforeCreatedAt) ||
      !Number.isFinite(Date.parse(beforeCreatedAt)) ||
      typeof beforeMessageId !== "string" ||
      !UUID_RE.test(beforeMessageId)) {
    throw new TypeError("A valid message cursor is required");
  }
}

function requirePageSize(value) {
  if (!Number.isInteger(value) || value < 1 || value > 50) {
    throw new RangeError("Page size must be between 1 and 50");
  }
  return value;
}

/**
 * Browser adapter for the accepted-connection messaging Edge Functions.
 * Supabase's Functions client attaches the current authenticated session;
 * actor IDs are intentionally never accepted from caller input.
 */
export function createConnectionMessagingClient({ supabase } = {}) {
  if (!supabase?.functions || typeof supabase.functions.invoke !== "function") {
    throw new TypeError("A configured Supabase client is required");
  }

  async function invoke(functionName, body) {
    const { data, error } = await supabase.functions.invoke(functionName, { body });
    if (error) {
      const message = typeof error.message === "string" ? error.message : "Messaging request failed";
      throw new Error(message);
    }
    if (!data || typeof data !== "object" || data.success !== true) {
      throw new Error(data?.error || "Messaging request returned an invalid response");
    }
    return data;
  }

  return Object.freeze({
    async sendMessage({ connectionId, message } = {}) {
      const connection_id = requireConnectionId(connectionId);
      if (typeof message !== "string") throw new TypeError("Message must be text");
      const normalizedMessage = message.trim();
      if (normalizedMessage.length < 1 || normalizedMessage.length > 5000) {
        throw new RangeError("Message must contain between 1 and 5000 characters");
      }
      return invoke("connection-message", {
        connection_id,
        message: normalizedMessage,
      });
    },

    async readMessages({
      connectionId,
      beforeCreatedAt = null,
      beforeMessageId = null,
      limit = 30,
    } = {}) {
      const connection_id = requireConnectionId(connectionId);
      requireCursor(beforeCreatedAt, beforeMessageId);
      const pageSize = requirePageSize(limit);
      const result = await invoke("connection-conversation", {
        connection_id,
        before_created_at: beforeCreatedAt,
        before_message_id: beforeMessageId,
        limit: pageSize,
      });
      if (!Array.isArray(result.messages) || typeof result.has_more !== "boolean") {
        throw new Error("Conversation response is invalid");
      }
      return result;
    },
  });
}
