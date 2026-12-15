import test from "node:test";
import assert from "node:assert/strict";
import { modules, readValue } from "../platform/workspace-panel.mjs";
test("module catalog matches the optional systems contract", () => {
  assert.deepEqual(
    Object.keys(modules).sort(),
    "attendance campaigns chat commissions contracts customers deductions leaves ratings reports sales targets tasks".split(
      " ",
    ),
  );
});
test("form values preserve explicit false, zero, selections and missing values", () => {
  assert.equal(readValue("boolean", { value: "no" }), false);
  assert.equal(readValue("amount", { value: "0" }), 0);
  assert.equal(readValue("number", { value: "" }), undefined);
  assert.deepEqual(
    readValue("multi", { selectedOptions: [{ value: "A" }, { value: "B" }] }),
    ["A", "B"],
  );
});
