import test from "node:test";
import assert from "node:assert/strict";
import {
  canStartConnectionConversation,
  canAccessConnectionConversation,
  canSendConnectionMessage,
} from "../platform/connection-chat-policy.mjs";

const accepted = {
  connectionStatus: "accepted",
  requesterId: "user-a",
  recipientId: "user-b",
  actorId: "user-a",
  otherUserId: "user-b",
  requesterActive: true,
  recipientActive: true,
};

test("conversation can start only for the two participants of an accepted connection", () => {
  assert.equal(canStartConnectionConversation(accepted), true);
  assert.equal(canStartConnectionConversation({ ...accepted, connectionStatus: "pending" }), false);
  assert.equal(canStartConnectionConversation({ ...accepted, actorId: "user-c" }), false);
  assert.equal(canStartConnectionConversation({ ...accepted, otherUserId: "user-c" }), false);
});

test("blocked or inactive users cannot create a connection conversation", () => {
  assert.equal(canStartConnectionConversation({ ...accepted, blocked: true }), false);
  assert.equal(canStartConnectionConversation({ ...accepted, requesterActive: false }), false);
  assert.equal(canStartConnectionConversation({ ...accepted, recipientActive: false }), false);
});

test("only active connection participants can access an accepted conversation", () => {
  const input = {
    connectionStatus: "accepted",
    actorId: "user-b",
    requesterId: "user-a",
    recipientId: "user-b",
    actorActive: true,
    otherUserActive: true,
  };
  assert.equal(canAccessConnectionConversation(input), true);
  assert.equal(canAccessConnectionConversation({ ...input, actorId: "user-c" }), false);
  assert.equal(canAccessConnectionConversation({ ...input, connectionStatus: "declined" }), false);
  assert.equal(canAccessConnectionConversation({ ...input, actorActive: false }), false);
  assert.equal(canAccessConnectionConversation({ ...input, otherUserActive: false }), false);
  assert.equal(canAccessConnectionConversation({ ...input, blocked: true }), false);
});

test("message sending follows the same accepted, active, unblocked participant gate", () => {
  const input = {
    connectionStatus: "accepted",
    actorId: "user-a",
    requesterId: "user-a",
    recipientId: "user-b",
    actorActive: true,
    otherUserActive: true,
  };
  assert.equal(canSendConnectionMessage(input), true);
  assert.equal(canSendConnectionMessage({ ...input, connectionStatus: "pending" }), false);
  assert.equal(canSendConnectionMessage({ ...input, blocked: true }), false);
});
