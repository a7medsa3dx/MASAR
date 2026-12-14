import test from "node:test";
import assert from "node:assert/strict";
import {
  canFollow, canBlock, validateReport, canViewPublicCompanyPage
} from "../platform/safety-policy.mjs";

const actor = { userId: "u1", status: "active" };

test("follow rules respect active state, visibility, target type and self-follow", () => {
  assert.equal(canFollow({ actor, target: { id: "u2", discoverable: true }, targetType: "person" }), true);
  assert.equal(canFollow({ actor, target: { id: "u2", discoverable: false }, targetType: "person" }), false);
  assert.equal(canFollow({ actor, target: { id: "u1", discoverable: true }, targetType: "person" }), false);
  assert.equal(canFollow({ actor, target: { id: "co1", public: true }, targetType: "company" }), true);
  assert.equal(canFollow({ actor, target: { id: "co1", public: false }, targetType: "company" }), false);
  assert.equal(canFollow({ actor: { ...actor, status: "suspended" }, target: { id: "co1", public: true }, targetType: "company" }), false);
});

test("blocks prevent follow in either direction", () => {
  assert.equal(canFollow({
    actor, target: { id: "u2", discoverable: true }, targetType: "person",
    blocks: [{ blockerId: "u2", blockedId: "u1" }]
  }), false);
  assert.equal(canBlock("u1", "u2"), true);
  assert.equal(canBlock("u1", "u1"), false);
});

test("reports require a supported target and reason with bounded details", () => {
  assert.equal(validateReport({
    reporterId: "u1", targetId: "u2", targetType: "person",
    reason: "impersonation", details: "Fake profile"
  }).details, "Fake profile");
  assert.throws(() => validateReport({
    reporterId: "u1", targetId: "u2", targetType: "person", reason: "unknown"
  }));
  assert.throws(() => validateReport({
    reporterId: "u1", targetId: "u1", targetType: "person", reason: "spam"
  }));
  assert.throws(() => validateReport({
    reporterId: "u1", targetId: "u2", targetType: "message",
    reason: "spam", details: "x".repeat(2001)
  }));
});

test("public company pages require active, public and non-suspended moderation state", () => {
  assert.equal(canViewPublicCompanyPage({ status: "active", public: true, moderationStatus: "approved" }), true);
  assert.equal(canViewPublicCompanyPage({ status: "active", public: false, moderationStatus: "approved" }), false);
  assert.equal(canViewPublicCompanyPage({ status: "active", public: true, moderationStatus: "suspended" }), false);
});
