/**
 * Privacy-first discovery contract.
 * Call only on trusted server-side data; never serialize raw profile rows to clients.
 */
const PUBLIC_PROFILE_FIELDS = Object.freeze([
  "userId", "username", "displayName", "avatarUrl", "headline", "companyLabel"
]);

export function normalizeDiscoveryQuery(value) {
  if (typeof value !== "string") throw new TypeError("search query must be a string");
  const query = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const length = Array.from(query).length;
  if (length < 3) return Object.freeze({ ok: false, reason: "query_too_short", query });
  if (length > 80) return Object.freeze({ ok: false, reason: "query_too_long", query });
  return Object.freeze({ ok: true, query });
}

export function canDiscoverProfile(profile, viewer, blockedPairs = []) {
  if (!viewer || typeof viewer.userId !== "string" || !viewer.userId || viewer.accountStatus !== "active") return false;
  if (!profile || profile.accountStatus !== "active" || profile.discoverable !== true) return false;
  if (!profile.userId || profile.userId === viewer?.userId) return false;
  const blocked = blockedPairs.some(pair =>
    (pair.blockerId === viewer?.userId && pair.blockedId === profile.userId) ||
    (pair.blockerId === profile.userId && pair.blockedId === viewer?.userId)
  );
  return !blocked;
}

export function toPublicProfileCard(profile) {
  if (!profile || typeof profile !== "object") throw new TypeError("profile is required");
  const card = {};
  for (const field of PUBLIC_PROFILE_FIELDS) {
    if (profile[field] !== undefined && profile[field] !== null) card[field] = profile[field];
  }
  return Object.freeze(card);
}

export function filterDiscoverableProfiles(profiles, viewer, blockedPairs = []) {
  if (!Array.isArray(profiles)) throw new TypeError("profiles must be an array");
  return profiles
    .filter(profile => canDiscoverProfile(profile, viewer, blockedPairs))
    .map(toPublicProfileCard);
}
