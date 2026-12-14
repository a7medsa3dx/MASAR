import test from "node:test";
import assert from "node:assert/strict";
import {
  profileAvatarObjectPath,
  companyBrandObjectPath,
  companyChatAttachmentObjectPath,
  employeeSignatureObjectPath,
  personalWallpaperObjectPath
} from "../platform/storage-object-paths.mjs";

const company = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const attachment = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("profile avatars use the exact global identity path and supported extension", () => {
  assert.equal(profileAvatarObjectPath(user, "PNG"), `profiles/${user}/avatar.png`);
  assert.throws(() => profileAvatarObjectPath("../user", "png"), /valid UUID/);
  assert.throws(() => profileAvatarObjectPath(user, "svg"), /unsupported image/);
});

test("company brand assets are nested under a validated company UUID", () => {
  assert.equal(companyBrandObjectPath(company, "manager-logo.webp"), `companies/${company}/brand/manager-logo.webp`);
  assert.throws(() => companyBrandObjectPath("../company", "logo.png"), /valid UUID/);
  assert.throws(() => companyBrandObjectPath(company, "../logo.png"), /safe single path segment/);
});

test("chat attachments encode company, employee, attachment UUID and one safe filename", () => {
  assert.equal(
    companyChatAttachmentObjectPath(company, user, attachment, "contract.pdf"),
    `companies/${company}/threads/${user}/${attachment}/contract.pdf`
  );
  assert.throws(() => companyChatAttachmentObjectPath(company, user, "../id", "file.pdf"), /valid UUID/);
  assert.throws(() => companyChatAttachmentObjectPath(company, user, attachment, "folder/file.pdf"), /safe single path segment/);
});

test("employee signatures are scoped by company and signing user", () => {
  assert.equal(employeeSignatureObjectPath(company, user, "employment-terms-2026.png"), `companies/${company}/employees/${user}/employment-terms-2026.png`);
  assert.throws(() => employeeSignatureObjectPath(company, user, ".."), /safe single path segment/);
});

test("personal wallpaper stays in a user-owned non-company namespace", () => {
  assert.equal(personalWallpaperObjectPath(user, "wallpaper-01.jpg"), `${user}/wallpapers/wallpaper-01.jpg`);
  assert.throws(() => personalWallpaperObjectPath(user, "nested/wallpaper.jpg"), /safe single path segment/);
});
