import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoints = [
  ["admin-update-company-settings", 16384],
  ["company-create", 8192],
  ["company-employee-directory", 4096],
  ["company-invitations", 8192],
  ["company-member-leave-settings", 8192],
  ["connection-conversation", 4096],
  ["connection-inbox", 4096],
  ["connection-message", 8192],
  ["connection-request", 4096],
  ["employee-attendance", 4096],
  ["employee-avatar-update", 4096],
  ["employee-directory-consent", 4096],
  ["profile-privacy-settings", 4096],
  ["push-dispatch", 16384],
  ["send-chat-push", 8192],
  ["user-block", 4096],
];

for (const [name, limit] of endpoints) {
  test(name + " bounds and validates JSON request bodies", () => {
    const source = readFileSync(
      new URL("../supabase/functions/" + name + "/index.ts", import.meta.url),
      "utf8",
    );
    assert.ok(source.includes('import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";'));
    assert.ok(source.includes("readLimitedRequestBody(req, " + limit + ")"));
    assert.ok(source.includes("REQUEST_TOO_LARGE"));
    assert.ok(source.includes("413"));
    assert.ok(source.includes("JSON.parse(rawBody)"));
    assert.ok(source.includes("Array.isArray(parsed)"));
    assert.ok(!source.includes("await req.json()"), "unbounded JSON parsing must not be reintroduced");
  });
}
