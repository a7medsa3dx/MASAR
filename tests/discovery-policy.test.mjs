import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDiscoveryQuery, canDiscoverProfile, toPublicProfileCard,
  filterDiscoverableProfiles
} from "../platform/discovery-policy.mjs";

const viewer = { userId: "viewer-1", accountStatus: "active" };
const visible = {
  userId: "person-2", username: "person.two", displayName: "Person Two",
  avatarUrl: "https://example.invalid/avatar.png", headline: "Sales",
  companyLabel: "Company A", discoverable: true, accountStatus: "active",
  employeeCode: "SECRET-001", phone: "+201000000000", salary: 99999
};

test("search starts at three Unicode characters and normalizes whitespace", () => {
  assert.equal(normalizeDiscoveryQuery("  ab ").reason, "query_too_short");
  assert.equal(normalizeDiscoveryQuery("  أحمد   سعد ").query, "أحمد سعد");
  assert.equal(normalizeDiscoveryQuery("abc").ok, true);
  assert.equal(normalizeDiscoveryQuery("x".repeat(81)).reason, "query_too_long");
});

test("only active discoverable profiles other than the viewer are discoverable", () => {
  assert.equal(canDiscoverProfile(visible, viewer), true);
  assert.equal(canDiscoverProfile({ ...visible, discoverable: false }, viewer), false);
  assert.equal(canDiscoverProfile({ ...visible, accountStatus: "suspended" }, viewer), false);
  assert.equal(canDiscoverProfile(visible, { userId: visible.userId }), false);
});

test("inactive or unidentified viewers cannot discover any profiles", () => {
  assert.equal(canDiscoverProfile(visible, null), false);
  assert.equal(canDiscoverProfile(visible, { userId: "viewer-1" }), false);
  assert.equal(canDiscoverProfile(visible, { ...viewer, accountStatus: "suspended" }), false);
});

test("a block in either direction hides the profile from search", () => {
  assert.equal(canDiscoverProfile(visible, viewer, [
    { blockerId: viewer.userId, blockedId: visible.userId }
  ]), false);
  assert.equal(canDiscoverProfile(visible, viewer, [
    { blockerId: visible.userId, blockedId: viewer.userId }
  ]), false);
});

test("public profile card is a strict allowlist and never leaks operational fields", () => {
  const card = toPublicProfileCard(visible);
  assert.deepEqual(Object.keys(card), [
    "userId", "username", "displayName", "avatarUrl", "headline", "companyLabel"
  ]);
  assert.equal("employeeCode" in card, false);
  assert.equal("phone" in card, false);
  assert.equal("salary" in card, false);
});

test("search results are filtered before the public projection", () => {
  const results = filterDiscoverableProfiles([
    visible,
    { ...visible, userId: "hidden", discoverable: false },
    { ...visible, userId: "blocked" }
  ], viewer, [{ blockerId: viewer.userId, blockedId: "blocked" }]);
  assert.deepEqual(results.map(x => x.userId), ["person-2"]);
});
