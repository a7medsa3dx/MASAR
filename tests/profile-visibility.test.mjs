import test from "node:test";
import assert from "node:assert/strict";
import { canViewProfile, canListEmployeeOnCompanyPage } from "../platform/profile-visibility.mjs";

const viewer = { userId: "u1", status: "active" };
const subject = { userId: "u2", status: "active" };
const memberships = [
  { userId: "u1", companyId: "co-a", status: "active" },
  { userId: "u2", companyId: "co-a", status: "active" },
  { userId: "u3", companyId: "co-b", status: "active" }
];
const connections = [{ requesterId: "u1", recipientId: "u3", status: "accepted" }];

test("profile visibility respects public, connection, company and private modes", () => {
  assert.equal(canViewProfile({ viewer, subject, visibility: "public" }), true);
  assert.equal(canViewProfile({ viewer, subject: { ...subject, userId: "u3" }, visibility: "connections", connections }), true);
  assert.equal(canViewProfile({ viewer, subject, visibility: "company", memberships }), true);
  assert.equal(canViewProfile({ viewer, subject: { ...subject, userId: "u3" }, visibility: "company", memberships }), false);
  assert.equal(canViewProfile({ viewer, subject, visibility: "private" }), false);
});

test("profile owner can view self but inactive users cannot view profiles", () => {
  assert.equal(canViewProfile({ viewer, subject: viewer, visibility: "private" }), true);
  assert.equal(canViewProfile({ viewer: { ...viewer, status: "suspended" }, subject, visibility: "public" }), false);
  assert.equal(canViewProfile({ viewer, subject: { ...subject, status: "suspended" }, visibility: "public" }), false);
});

test("blocking hides profiles regardless of public visibility", () => {
  assert.equal(canViewProfile({
    viewer, subject, visibility: "public",
    blocks: [{ blockerId: "u2", blockedId: "u1" }]
  }), false);
});

test("company directory listing requires explicit employee consent", () => {
  const identity = { userId: "u1", status: "active" };
  const membership = { userId: "u1", companyId: "co-a", status: "active" };
  assert.equal(canListEmployeeOnCompanyPage({ identity, membership, companyId: "co-a", employeeDirectoryConsent: true }), true);
  assert.equal(canListEmployeeOnCompanyPage({ identity, membership, companyId: "co-a", employeeDirectoryConsent: false }), false);
  assert.equal(canListEmployeeOnCompanyPage({ identity: { ...identity, status: "suspended" }, membership, companyId: "co-a", employeeDirectoryConsent: true }), false);
});
