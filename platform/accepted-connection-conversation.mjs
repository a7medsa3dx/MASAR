import { createConnectionMessagingClient } from "./connection-messaging-client.mjs";
import { createConnectionConversationController } from "./connection-conversation-controller.mjs";
import { mountConnectionConversationView } from "./connection-conversation-dom-view.mjs";

/**
 * Composes the browser client, conversation controller and DOM view.
 * This is a presentation gate only: the Edge Functions remain authoritative
 * for identity, accepted-connection status, account state and block checks.
 */
export function mountAcceptedConnectionConversation({
  enabled = false,
  connectionStatus,
  connectionId,
  supabase,
  root,
  documentRef = globalThis.document,
  locale = "ar",
  pageSize = 30,
  onChange = () => {},
} = {}) {
  if (enabled !== true) throw new Error("Connection messaging is not enabled");
  if (connectionStatus !== "accepted") {
    throw new Error("An accepted connection is required");
  }
  if (typeof onChange !== "function") throw new TypeError("onChange must be a function");

  const client = createConnectionMessagingClient({ supabase });
  const controller = createConnectionConversationController({
    client,
    connectionId,
    pageSize,
    onChange,
  });

  let view;
  try {
    view = mountConnectionConversationView({ root, controller, documentRef, locale });
  } catch (error) {
    controller.destroy();
    throw error;
  }

  let destroyed = false;
  return Object.freeze({
    controller,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      view.destroy();
      controller.destroy();
    },
  });
}
