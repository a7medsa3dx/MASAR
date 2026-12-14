import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scanEmployeeCodeUsage, summarizeEmployeeCodeUsage } from "../platform/employee-code-inventory.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const usages = scanEmployeeCodeUsage(html);
const summary = summarizeEmployeeCodeUsage(usages);

test("employee_code migration inventory matches the measured legacy source", () => {
  assert.equal(summary.occurrences, 48);
  assert.equal(summary.sourceLines, 43);
  assert.deepEqual(summary.unclassified, []);
});

test("employee_code usage is separated into actionable migration categories", () => {
  assert.ok(summary.categories.username_compatibility > 0);
  assert.ok(summary.categories.employee_code_input_or_lookup > 0);
  assert.ok(summary.categories.employee_directory_or_display > 0);
  assert.ok(summary.categories.attendance_or_reporting > 0);
});

test("scanner reports exact source lines and occurrence counts", () => {
  const sample = scanEmployeeCodeUsage('const employee_code = "A";\nprofile.employee_code;');
  assert.deepEqual(sample.map(item => item.line), [1, 2]);
  assert.equal(sample.reduce((sum, item) => sum + item.count, 0), 2);
});
