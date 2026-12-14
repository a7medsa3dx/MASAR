import test from "node:test";
import assert from "node:assert/strict";
import { createCompanyStoragePaths } from "../platform/company-storage-context.mjs";

const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const employee = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const attachment = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function snapshot(role = "owner") {
  return {
    status: "ready",
    active: {
      actor: { user_id: user, company_id: companyId, role },
      company: { id: companyId, role }
    }
  };
}

test("storage paths require a ready server-resolved company context", () => {
  assert.throws(() => createCompanyStoragePaths({ status: "loading" }, user), /active server-resolved/);
  assert.throws(() => createCompanyStoragePaths({ status: "ready", active: null }, user), /active server-resolved/);
});

test("storage paths reject a mismatched authenticated identity or company actor", () => {
  assert.throws(() => createCompanyStoragePaths(snapshot(), employee), /do not match/);
  const wrongCompany = snapshot();
  wrongCompany.active.actor.company_id = employee;
  assert.throws(() => createCompanyStoragePaths(wrongCompany, user), /do not match/);
  const wrongRole = snapshot();
  wrongRole.active.company.role = "member";
  assert.throws(() => createCompanyStoragePaths(wrongRole, user), /do not match/);
});

test("valid context builds company-scoped assets, attachments and own signature paths", () => {
  const paths = createCompanyStoragePaths(snapshot("admin"), user);
  assert.equal(paths.brandAsset("logo.webp"), `companies/${companyId}/brand/logo.webp`);
  assert.equal(paths.chatAttachment(employee, attachment, "invoice.pdf"),
    `companies/${companyId}/threads/${employee}/${attachment}/invoice.pdf`);
  assert.equal(paths.ownSignature("employment-terms.png"),
    `companies/${companyId}/employees/${user}/employment-terms.png`);
  assert.equal(paths.ownWallpaper("wallpaper.jpg"), `${user}/wallpapers/wallpaper.jpg`);
});

test("non-admin members cannot construct company brand upload paths", () => {
  const paths = createCompanyStoragePaths(snapshot("member"), user);
  assert.throws(() => paths.brandAsset("logo.png"), /owner or admin/);
  assert.equal(paths.ownSignature("terms.png"),
    `companies/${companyId}/employees/${user}/terms.png`);
});

test("manager and team leader roles can build scoped personal paths but not company branding", () => {
  for (const role of ["manager", "team_leader"]) {
    const paths = createCompanyStoragePaths(snapshot(role), user);
    assert.equal(paths.role, role);
    assert.equal(paths.chatAttachment(user, attachment, "file.pdf"),
      `companies/${companyId}/threads/${user}/${attachment}/file.pdf`);
    assert.equal(paths.ownSignature("terms.png"),
      `companies/${companyId}/employees/${user}/terms.png`);
    assert.throws(() => paths.brandAsset("logo.png"), /owner or admin/);
  }
});

test("invalid company or path segments remain rejected by canonical builders", () => {
  const paths = createCompanyStoragePaths(snapshot(), user);
  assert.throws(() => paths.brandAsset("../logo.png"), /safe single path segment/);
  assert.throws(() => paths.ownWallpaper("nested/file.png"), /safe single path segment/);
});
