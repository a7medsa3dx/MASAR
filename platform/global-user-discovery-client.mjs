const MIN_QUERY_LENGTH = 3;
const MAX_QUERY_LENGTH = 80;
const MAX_RESULTS = 25;

function normalizeQuery(value) {
  if (typeof value !== "string") throw new TypeError("Search query must be text");
  const query = value.trim().replace(/\s+/g, " ");
  if (query.length < MIN_QUERY_LENGTH || query.length > MAX_QUERY_LENGTH) {
    throw new RangeError("Search query must contain 3-80 characters");
  }
  return query;
}

function normalizeUsers(value) {
  if (!Array.isArray(value)) throw new TypeError("Invalid discovery response");
  return value.slice(0, MAX_RESULTS).map(user => {
    if (!user || typeof user.userId !== "string" ||
        typeof user.username !== "string" || typeof user.displayName !== "string") {
      throw new TypeError("Discovery returned an invalid profile");
    }
    return Object.freeze({
      userId: user.userId,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: typeof user.avatarUrl === "string" ? user.avatarUrl : null,
      headline: typeof user.headline === "string" ? user.headline : null,
    });
  });
}

/**
 * Privacy-first global profile search adapter.
 * The server enforces discoverability, account status and bilateral blocks.
 * This client never supplies or trusts a viewer/actor ID.
 */
export function createGlobalUserDiscoveryClient({ supabase } = {}) {
  if (!supabase?.functions || typeof supabase.functions.invoke !== "function") {
    throw new TypeError("An authenticated Supabase client is required");
  }

  return Object.freeze({
    async search(rawQuery) {
      const query = normalizeQuery(rawQuery);
      const { data, error } = await supabase.functions.invoke("global-user-discovery", {
        body: { query },
      });
      if (error) throw error;
      if (!data || data.success !== true) {
        throw new Error(data?.error || "Unable to search users");
      }
      return Object.freeze(normalizeUsers(data.users));
    },
  });
}
