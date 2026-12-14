import test from "node:test";
import assert from "node:assert/strict";
import {
  canRequestConnection, transitionConnection, canStartConversation,
  canReadConversationMessage
} from "../platform/relationship-policy.mjs";

const requester = { userId: "u1", status: "active" };
const recipient = { userId: "u2", status: "active" };
const memberships = [
  { userId: "u1", companyId: "co-a", status: "active" },
  { userId: "u2", companyId: "co-b", status: "active" },
  { userId: "u3", companyId: "co-a", status: "active" }
];
const pending = { requesterId: "u1", recipientId: "u2", status: "pending" };
const accounts = [{ userId: "u1", status: "active" }, { userId: "u2", status: "active" }, { userId: "u3", status: "active" }];

test("connection requests honor recipient privacy and shared-company scope", () => {
  assert.equal(canRequestConnection({ requester, recipient, recipientPolicy: "any_teamhub_user" }), true);
  assert.equal(canRequestConnection({ requester, recipient, recipientPolicy: "nobody" }), false);
  assert.equal(canRequestConnection({ requester, recipient, recipientPolicy: "company_only", memberships }), false);
  assert.equal(canRequestConnection({
    requester, recipient: { userId: "u3", status: "active" },
    recipientPolicy: "company_only", memberships
  }), true);
});

test("suspension, self-requests and blocks prevent connection requests", () => {
  assert.equal(canRequestConnection({ requester, recipient: requester, recipientPolicy: "any_teamhub_user" }), false);
  assert.equal(canRequestConnection({
    requester, recipient: { ...recipient, status: "suspended" },
    recipientPolicy: "any_teamhub_user"
  }), false);
  assert.equal(canRequestConnection({
    requester, recipient, recipientPolicy: "any_teamhub_user",
    blocks: [{ blockerId: "u2", blockedId: "u1" }]
  }), false);
});

test("only the recipient accepts/declines and requester cancels pending requests", () => {
  assert.equal(transitionConnection(pending, "accepted", "u2").status, "accepted");
  assert.equal(transitionConnection(pending, "declined", "u2").status, "declined");
  assert.equal(transitionConnection(pending, "cancelled", "u1").status, "cancelled");
  assert.throws(() => transitionConnection(pending, "accepted", "u3"));
  assert.throws(() => transitionConnection(pending, "declined", "u1"));
});

test("cross-company chat requires accepted connection and no block", () => {
  assert.equal(canStartConversation({ userA: "u1", userB: "u2", accounts, memberships }), false);
  assert.equal(canStartConversation({
    userA: "u1", userB: "u2", accounts, memberships,
    connection: { ...pending, status: "accepted" }
  }), true);
  assert.equal(canStartConversation({
    userA: "u1", userB: "u2", accounts, memberships,
    connection: { ...pending, status: "accepted" },
    blocks: [{ blockerId: "u1", blockedId: "u2" }]
  }), false);
});

test("suspended global identities cannot message despite active memberships", () => {
  assert.equal(canStartConversation({ userA: "u1", userB: "u3", accounts: accounts.map(a => a.userId === "u3" ? { ...a, status: "suspended" } : a), memberships }), false);
});

test("same-company colleagues can message and conversation reads require membership", () => {
  assert.equal(canStartConversation({ userA: "u1", userB: "u3", accounts, memberships }), true);
  assert.equal(canReadConversationMessage("u1", ["u1", "u2"]), true);
  assert.equal(canReadConversationMessage("u3", ["u1", "u2"]), false);
  assert.equal(canReadConversationMessage("u1", ["u1", "u2"], "suspended"), false);
});
