import { chromium } from "playwright-core";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { buildStagingPreview } from "../scripts/build-staging-preview.mjs";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
const temp = await mkdtemp("/tmp/teamhub-ws-"),
  outDir = temp + "/app";
const appOrigin = "http://127.0.0.1:19301",
  backendOrigin = "http://127.0.0.1:19302";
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
  let holdNext = false;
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
    const dest = p.startsWith("/auth/v1/")
      ? "http://127.0.0.1:19999"
      : "http://127.0.0.1:13000";
    const response = await route.fetch({
      url: dest + p.replace(/^\/(auth|rest)\/v1/, "") + url.search,
    });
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
  await button("حفظ إصدار جديد").click();
  await fill("ملاحظة", "Private Beta");
  await button("تسجيل").click();
  await page.getByText(/^approved/).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await button("حسابي الشخصي").click();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/logout") && r.ok()),
    button("تسجيل الخروج").click(),
  ]);
  await button("سجّل دخول").waitFor();
  assert.equal(await page.locator("nav button").count(), 0);
  await page.unrouteAll({ behavior: "wait" });
  console.log("Workspace browser passed");
} finally {
  await browser.close();
  await rm(temp, { recursive: true });
}
