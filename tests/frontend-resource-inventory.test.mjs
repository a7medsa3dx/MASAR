import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFrontendResourceInventory, classifyFrontendResource } from "../platform/frontend-resource-inventory.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const inventory = buildFrontendResourceInventory(html);

test("every legacy table, RPC and Edge Function callsite has an explicit tenant migration domain", () => {
  assert.equal(inventory.tableCallCount, 260);
  assert.equal(inventory.tableResources.length, 53);
  assert.equal(inventory.rpcCallCount, 9);
  assert.ok(inventory.edgeCallCount >= 4);
  assert.deepEqual(inventory.unmappedTables, []);
  assert.deepEqual(inventory.unmappedRpcs, []);
  assert.deepEqual(inventory.unmappedEdges, []);
});

test("the legacy inventory separates operational data from storage buckets", () => {
  const domains = inventory.tableResources;
  assert.ok(domains.includes("employee-signatures"));
  assert.ok(domains.includes("employee-chat-files"));
  assert.ok(domains.includes("company-media"));
});

test("tenant cutover documentation matches the measured current branch inventory", () => {
  const doc = readFileSync(new URL("../docs/TEAMHUB_PRO_FRONTEND_TENANT_CUTOVER.md", import.meta.url), "utf8");
  assert.match(doc, new RegExp(`${inventory.tableCallCount} table calls across ${inventory.tableResources.length} distinct resources`));
  assert.match(doc, new RegExp(`${inventory.rpcCallCount} RPC calls`));
  assert.match(doc, new RegExp(`${inventory.edgeCallCount} Edge Function invocations`));
});

test("inventory remains descriptive and never grants tenant authorization", () => {
  assert.match(
    readFileSync(new URL("../platform/frontend-resource-inventory.mjs", import.meta.url), "utf8"),
    /not an authorization layer/
  );
});

test("every discovered frontend resource has an explicit ownership class", () => {
  for (const resource of inventory.tableResources) {
    assert.ok(classifyFrontendResource(resource), `Missing ownership class: ${resource}`);
  }
});

test("global identity and legacy singleton resources are not auto-classified as tenant rows", () => {
  assert.equal(classifyFrontendResource("profiles"), "global_identity");
  assert.equal(classifyFrontendResource("company_settings"), "legacy_singleton");
  assert.equal(classifyFrontendResource("app_settings"), "platform_configuration");
  assert.equal(classifyFrontendResource("application_types"), "shared_catalog");
  assert.equal(classifyFrontendResource("attendance"), "tenant_owned");
});

test("private storage assets remain explicitly private in the ownership map", () => {
  assert.equal(classifyFrontendResource("employee-chat-files"), "tenant_storage_private");
  assert.equal(classifyFrontendResource("employee-signatures"), "tenant_storage_private");
  assert.equal(classifyFrontendResource("company-media"), "tenant_storage_public");
  assert.equal(classifyFrontendResource("not-a-real-resource"), null);
});
