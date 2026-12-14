import test from "node:test";
import assert from "node:assert/strict";
import { buildCompanySelectionViewModel } from "../platform/company-selection-view-model.mjs";

test("company picker exposes only server-provided company summaries and localized role labels", () => {
  const model = buildCompanySelectionViewModel({
    company: {
      status: "selection_required",
      companies: [
        { id: "co-a", name: "Alpha", role: "owner", secret: "must-not-leak" },
        { id: "co-b", name: "Beta", role: "member" },
        { id: "", name: "Invalid", role: "owner" },
        { id: "co-c", name: "", role: "owner" }
      ]
    }
  }, "en");

  assert.equal(model.visible, true);
  assert.equal(model.status, "selection_required");
  assert.equal(model.text.title, "Choose a workspace");
  assert.deepEqual(model.companies, [
    { id: "co-a", name: "Alpha", role: "owner", roleLabel: "Company owner" },
    { id: "co-b", name: "Beta", role: "member", roleLabel: "Member" }
  ]);
  assert.equal("secret" in model.companies[0], false);
});

test("Arabic role labels are localized without changing authorization role values", () => {
  const model = buildCompanySelectionViewModel({
    status: "selection_required",
    companies: [
      { id: "co-a", name: "ألفا", role: "team_leader" },
      { id: "co-b", name: "بيتا", role: "manager" }
    ]
  }, "ar");

  assert.equal(model.companies[0].role, "team_leader");
  assert.equal(model.companies[0].roleLabel, "قائد فريق");
  assert.equal(model.companies[1].roleLabel, "مدير");
});

test("duplicate company IDs or unsupported roles fail closed", () => {
  const duplicate = buildCompanySelectionViewModel({
    status: "selection_required",
    companies: [
      { id: "co-a", name: "Alpha", role: "owner" },
      { id: "co-a", name: "Alpha copy", role: "member" }
    ]
  }, "en");
  assert.equal(duplicate.status, "unavailable");
  assert.deepEqual(duplicate.companies, []);
  assert.equal(duplicate.text.action, null);

  const unknownRole = buildCompanySelectionViewModel({
    status: "selection_required",
    companies: [
      { id: "co-a", name: "Alpha", role: "super_admin" },
      { id: "co-b", name: "Beta", role: "member" }
    ]
  });
  assert.equal(unknownRole.status, "unavailable");
  assert.deepEqual(unknownRole.companies, []);
});

test("ready and unauthenticated sessions do not show the picker", () => {
  assert.equal(buildCompanySelectionViewModel({ company: { status: "ready" } }).visible, false);
  assert.equal(buildCompanySelectionViewModel({ company: { status: "unauthenticated" } }).visible, false);
});

test("loading and error states are localized", () => {
  const loading = buildCompanySelectionViewModel({ company: { status: "loading" } }, "en");
  assert.equal(loading.text.loading, "Verifying company access...");
  const error = buildCompanySelectionViewModel({ company: { status: "error" } }, "ar");
  assert.equal(error.text.message, "تعذر تحميل الشركات المتاحة. حاول مرة أخرى.");
  assert.equal(error.text.action, "إعادة المحاولة");
});

test("unknown state fails closed with no company options", () => {
  const model = buildCompanySelectionViewModel({ company: { status: "unexpected", companies: [{ id: "x", name: "X", role: "member" }] } });
  assert.equal(model.status, "unavailable");
  assert.deepEqual(model.companies, []);
  assert.equal(model.text.message, "لا توجد شركات متاحة لهذا الحساب.");
});

test("company context conflicts and suspended accounts show specific localized guidance", () => {
  const conflict = buildCompanySelectionViewModel({
    company: { status: "error", reason: "company_membership_conflict" }
  }, "ar");
  assert.match(conflict.text.message, /تعارض في عضويات حسابك/);
  assert.equal(conflict.text.action, "إعادة المحاولة");

  const suspended = buildCompanySelectionViewModel({
    company: { status: "error", reason: "account_inactive" }
  }, "en");
  assert.match(suspended.text.message, /Access to your account is suspended/);
  assert.equal(suspended.text.action, null);

  const notReady = buildCompanySelectionViewModel({
    company: { status: "error", reason: "company_settings_not_ready" }
  }, "en");
  assert.match(notReady.text.message, /not fully configured yet/);
});

test("one remaining verified offer is presented only after a denied choice",()=>{
  const company={status:"selection_required",companies:[{id:"co-b",name:"Beta",role:"member"}]};
  assert.equal(buildCompanySelectionViewModel({company},"en").status,"unavailable");
  const remaining=buildCompanySelectionViewModel({company:{...company,reason:"company_access_denied"}},"en");
  assert.equal(remaining.status,"selection_required");
  assert.deepEqual(remaining.companies.map(c=>c.id),["co-b"]);
});
