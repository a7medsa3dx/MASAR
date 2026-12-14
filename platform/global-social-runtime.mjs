import { createGlobalUserDiscoveryClient } from "./global-user-discovery-client.mjs";
import { createGlobalConnectionClient } from "./global-connection-client.mjs";
import { mountGlobalUserDiscoveryView } from "./global-user-discovery-view.mjs";
import { mountGlobalConnectionInboxView } from "./global-connection-inbox-view.mjs";

/**
 * Mounts the global people search and connection inbox as one opt-in UI unit.
 * Authentication, privacy, account status and relationship checks remain
 * authoritative in the Supabase Edge Functions.
 */
export function mountGlobalSocialRuntime({
  enabled = false,
  supabase,
  discoveryRoot,
  inboxRoot,
  onProfileOpen = () => {},
  onOpenConversation = () => {},
  onConnectionChange = () => {},
  documentRef = globalThis.document,
  locale = "ar",
} = {}) {
  if (enabled !== true) throw new Error("Global social features are not enabled");
  if (!discoveryRoot || !inboxRoot || discoveryRoot === inboxRoot) {
    throw new TypeError("Separate discovery and inbox roots are required");
  }
  if (typeof onProfileOpen !== "function" ||
      typeof onOpenConversation !== "function" ||
      typeof onConnectionChange !== "function") {
    throw new TypeError("Global social callbacks must be functions");
  }

  const discoveryClient = createGlobalUserDiscoveryClient({ supabase });
  const connectionClient = createGlobalConnectionClient({ supabase });
  const viewOptions = { documentRef, locale: locale === "en" ? "en" : "ar" };
  let discoveryView;
  let inboxView;

  try {
    discoveryView = mountGlobalUserDiscoveryView({
      ...viewOptions,
      root: discoveryRoot,
      client: discoveryClient,
      connectionClient,
      onProfileOpen,
      onConnectionChange,
    });
    inboxView = mountGlobalConnectionInboxView({
      ...viewOptions,
      root: inboxRoot,
      client: connectionClient,
      onProfileOpen,
      onOpenConversation,
    });
  } catch (error) {
    discoveryView?.destroy();
    inboxView?.destroy();
    throw error;
  }

  let destroyed = false;
  return Object.freeze({
    refresh() {
      if (destroyed) return Promise.resolve();
      return inboxView.refresh();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      inboxView.destroy();
      discoveryView.destroy();
    },
  });
}
