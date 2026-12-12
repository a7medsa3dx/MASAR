import { chromium } from "playwright-core";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { buildStagingPreview } from "../scripts/build-staging-preview.mjs";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { buildPersonalIdentityHandler } from "../supabase/functions/personal-identity/handler.mjs";
const temp = await mkdtemp("/tmp/teamhub-ws-"),
  outDir = temp + "/app";
const appOrigin = "http://127.0.0.1:19301",
  backendOrigin = "http://127.0.0.1:19302";
const localBackend = process.env.WORKSPACE_LOCAL_URL;
const serviceKey = process.env.WORKSPACE_LOCAL_SERVICE_KEY;
let identity;
if (localBackend && serviceKey) {
  assert.equal(new URL(localBackend).hostname, "127.0.0.1");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  identity = buildPersonalIdentityHandler({
    enabled: () => true,
    allowedOrigins: [appOrigin],
    getAuthClient: () => createClient(localBackend, serviceKey, options),
    getAccountClient: () => createClient(localBackend, serviceKey, options),
  });
}
const receiptPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII=",
  "base64",
);
const sdk = (
  await build({
    stdin: {
      contents: 'export {createClient} from "@supabase/supabase-js"',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: "esm",
  })
).outputFiles[0].text;
const creds = {
  email: crypto.randomUUID() + "@example.org",
  password: "Test9" + crypto.randomUUID(),
};
const signup = await fetch("http://127.0.0.1:19999/signup", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(creds),
}).then((r) => r.json());
const userId = signup.user.id;
assert.match(userId, /^[a-f0-9-]{36}$/);
execFileSync("docker", [
  "exec",
  process.argv[2],
  "psql",
  "-U",
  "postgres",
  "-c",
  "insert into profiles(id) values('" + userId + "')",
]);
await buildStagingPreview({
  appOrigin,
  backendOrigin,
  publishableKey: "sb_publishable_synthetic_personal_browser_fixture",
  outDir,
  personalSignupEnabled: true,
  workspaces: true,
});
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => console.error(e.message));
  let holdNext = false, dropWrite = false, holdWrite = false;
  const writeArrived = Promise.withResolvers(), releaseWrite = Promise.withResolvers();
  const replayedWrites = [];
  const pending = Promise.withResolvers(),
    release = Promise.withResolvers();
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname;
    const headers = {
      "Access-Control-Allow-Origin": appOrigin,
      "Access-Control-Allow-Headers": "*",
    };
    if (
      url.origin === appOrigin &&
      (p === "/personal" || /^\/platform\/[a-z-]+\.mjs$/.test(p))
    )
      return route.fulfill({
        path: outDir + (p === "/personal" ? "/personal.html" : p),
      });
    if (url.origin === "https://cdn.jsdelivr.net")
      return route.fulfill({
        headers,
        contentType: "text/javascript",
        body: sdk,
      });
    if (url.origin !== backendOrigin) return route.abort();
    if (p === "/functions/v1/personal-identity" && identity) {
      const response = await identity(new Request(req.url(), {
        method: req.method(), headers: req.headers(), body: req.postData() ?? undefined,
      }));
      return route.fulfill({
        status: response.status, headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    }
    if (p === "/functions/v1/personal-identity")
      return route.fulfill({
        headers,
        json: {
          success: true,
          identity: {
            userId,
            accountStatus: "active",
            emailVerified: true,
            anonymous: false,
          },
        },
      });
    if (p.startsWith("/functions/"))
      return route.fulfill({ headers, status: 404, json: {} });
    const storage = p.startsWith("/storage/v1/") && process.env.WORKSPACE_STORAGE_ORIGIN;
    if (storage) assert.equal(new URL(storage).hostname, "127.0.0.1");
    const dest = storage || (p.startsWith("/auth/v1/")
      ? "http://127.0.0.1:19999"
      : "http://127.0.0.1:13000");
    const response = await route.fetch({
      url: dest + p.replace(/^\/(auth|rest|storage)\/v1/, "") + url.search,
    });
    if (p.endsWith("/workspace_action")) {
      replayedWrites.push(req.postDataJSON());
      if (holdWrite) {
        holdWrite = false;
        assert(response.ok());
        writeArrived.resolve();
        await releaseWrite.promise;
      }
      if (dropWrite) {
        dropWrite = false;
        assert(response.ok());
        return route.abort("internetdisconnected");
      }
    }
    if (holdNext && p.endsWith("/workspace_form")) {
      holdNext = false;
      pending.resolve();
      await release.promise;
    }
    return route.fulfill({
      response,
      headers: { ...response.headers(), ...headers },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const newRecord = () => page.locator("form").filter({ has: button("تسجيل") });
  const fill = (name, value) =>
    page.getByLabel(name, { exact: true }).fill(value);
  await page.goto(appOrigin + "/personal");
  await fill("البريد الإلكتروني", creds.email);
  await fill("كلمة المرور", creds.password);
  await button("سجّل دخول").click();
  await button("شركة جديدة").waitFor();
  await page.reload();
  for (const [name, mod] of [
    ["Alpha", "الحضور والانصراف"],
    ["Beta", "المهام والمذكرات"],
  ]) {
    await button("شركة جديدة").click();
    for (const [label, v] of Object.entries({
      "اسم الشركة": name,
      "رمز الشركة بالإنجليزية": crypto.randomUUID(),
      النشاط: "Demo",
      الدولة: "EG",
      "العملة (ISO)": "EGP",
    }))
      await fill(label, v);
    await page.getByLabel(mod, { exact: true }).check();
    if (name === "Alpha") {
      for (const [label, value] of Object.entries({
        "بداية العمل": "08:30",
        "نهاية العمل": "16:30",
        "دقائق الاستراحة": "20",
        "دقائق السماح بالتأخير": "5",
        "نطاق الموقع بالمتر": "80",
        "خط العرض": "30",
        "خط الطول": "31",
      })) await fill(label, value);
    }
    await button("إنشاء الشركة").click();
    await button(mod).waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await button("المهام والمذكرات").click();
  await page.getByText("تخصيص النموذج والاعتماد").click();
  await button("إضافة حقل").click();
  await fill("المفتاح بالإنجليزية", "memo");
  await fill("اسم الحقل", "ملاحظة");
  if (process.env.WORKSPACE_STORAGE_ORIGIN) {
    await button("إضافة حقل").click();
    const field = page.getByText("تخصيص النموذج والاعتماد", { exact: true }).locator("..").locator("fieldset").last();
    await field.getByLabel("المفتاح بالإنجليزية", { exact: true }).fill("receipt");
    await field.getByLabel("اسم الحقل", { exact: true }).fill("المرفق");
    await field.locator("select").first().selectOption("attachment");
  }
  await button("حفظ إصدار جديد").click();
  await fill("ملاحظة", "Private Beta");
  if (process.env.WORKSPACE_STORAGE_ORIGIN) {
    await page.getByLabel("المرفق", { exact: true }).setInputFiles({
      name: "receipt.png", mimeType: "image/png",
      buffer: receiptPng,
    });
  }
  await button("تسجيل").click();
  await page.getByText(/^approved/).waitFor();
  if (process.env.WORKSPACE_STORAGE_ORIGIN) {
    await page.getByText(/^approved/).click();
    const download = page.waitForEvent("download");
    await button("تنزيل المرفق").click();
    assert.deepEqual(await readFile(await (await download).path()), receiptPng);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  dropWrite = true;
  await newRecord().getByLabel("ملاحظة", { exact: true }).fill("Offline retry");
  await button("تسجيل").click();
  await page.getByText("الرد غير مؤكد.", { exact: false }).waitFor();
  await button("تسجيل").click();
  await page.locator("summary").filter({ hasText: /^approved/ }).nth(1).waitFor();
  assert.deepEqual(replayedWrites.at(-2), replayedWrites.at(-1));
  assert.equal(await page.locator("summary").filter({ hasText: /^approved/ }).count(), 2);
  holdNext = true;
  await button("المهام والمذكرات").click();
  await Promise.race([
    pending.promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error("No form request")), 5000),
    ),
  ]);
  await button("Alpha · owner").click();
  await button("الحضور والانصراف").waitFor();
  const stale = page.waitForResponse((r) =>
    r.url().endsWith("/workspace_form"),
  );
  release.resolve();
  await (await stale).finished();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  assert(!(await page.locator("body").textContent()).includes("Private Beta"));
  assert.equal(
    await page.locator("aside").getByText("المهام والمذكرات").count(),
    0,
  );
  await button("Beta · owner").click();
  await button("المهام والمذكرات").click();
  await newRecord().getByLabel("ملاحظة", { exact: true }).fill("After logout");
  holdWrite = true;
  await button("تسجيل").click();
  await Promise.race([
    writeArrived.promise,
    new Promise((_, reject) => setTimeout(() => reject(Error("No mutation to hold")), 5000)),
  ]);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/logout") && r.ok()),
    button("تسجيل الخروج").click(),
  ]);
  await button("سجّل دخول").waitFor();
  releaseWrite.resolve();
  assert.equal(await page.locator("nav button").count(), 0);
  assert.equal(await page.getByText("After logout", { exact: false }).count(), 0);
  await page.unrouteAll({ behavior: "wait" });
  console.log("Workspace browser passed");
} finally {
  await browser.close();
  await rm(temp, { recursive: true });
}
