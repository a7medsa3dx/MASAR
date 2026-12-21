import { createClient } from "npm:@supabase/supabase-js@2";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { resolveTenantActor } from "../_shared/tenant-auth.ts";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const baseCorsHeaders = {
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders: Record<string, string> = { ...baseCorsHeaders };
  if (origin && (origin === "https://teamhub-pro.pages.dev" ||
      origin === "https://masar-web.pages.dev" ||
      origin === allowStagingPreviewOrigin(name => Deno.env.get(name)))) {
    corsHeaders["Access-Control-Allow-Origin"] = origin;
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const respond = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    if (req.method !== "POST") return respond({ error: "طريقة الطلب غير مسموحة" }, 405);
    const rawBody = await readLimitedRequestBody(req, 4096);
    if (rawBody === null) {
      return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "Invalid login request." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "Invalid login request." }, 400);
    }
    const { username, password, locale } = body;
    const language = locale === "en" ? "en" : "ar";
    const loginName = String(username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(loginName) || typeof password !== "string" || password.length < 8) {
      return respond({ error: language === "en" ? "Invalid username or password." : "اسم المستخدم أو كلمة المرور غير صحيحة." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(url, serviceKey);

    // Username is the only login identifier. Employee codes are never accepted as login aliases.
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id, employee_code, username, auth_email, active, account_status")
      .eq("username", loginName)
      .maybeSingle();

    if (profileError || !profile) {
      return respond({ error: language === "en" ? "Invalid username or password." : "اسم المستخدم أو كلمة المرور غير صحيحة." }, 401);
    }

    const email = String(profile.auth_email ?? "").trim().toLowerCase();
    if (!email) {
      console.error("employee-login missing stable Auth email mapping", profile.id);
      return respond({ error: language === "en" ? "Account identity is not configured." : "تعذر التحقق من هوية الحساب." }, 403);
    }

    if (profile.active !== true || profile.account_status !== "active") {
      return respond({
        code: "ACCOUNT_SUSPENDED",
        error: language === "en"
          ? "Your access to TEAMHUB is currently suspended."
          : "تم إيقاف حسابك عن استخدام TEAMHUB حاليًا."
      }, 403);
    }

    // Enable tenant membership enforcement only after the approved additive
    // schema migration and frontend company-selection cutover are deployed.
    // Default-off preserves the existing single-company production login path.
    const tenantMembershipsEnforced =
      Deno.env.get("TENANT_COMPANY_MEMBERSHIPS_ENFORCED") === "true";
    const membershipResolution = tenantMembershipsEnforced
      ? await resolveTenantActor(admin, profile.id)
      : null;

    if (membershipResolution && !membershipResolution.ok &&
        membershipResolution.code !== "COMPANY_SELECTION_REQUIRED") {
      const code = membershipResolution.code;
      const message = language === "en"
        ? "Your account has no active company access. Contact a company administrator."
        : "لا توجد عضوية شركة نشطة لحسابك. تواصل مع مسؤول الشركة.";
      return respond({ code, error: message }, 403);
    }

    const client = createClient(url, anonKey);
    const { data, error: loginError } = await client.auth.signInWithPassword({ email, password });
    if (loginError || !data.session || data.user.id !== profile.id) {
      return respond({ error: language === "en" ? "Invalid username or password." : "اسم المستخدم أو كلمة المرور غير صحيحة." }, 401);
    }

    return respond({
      success: true,
      session: data.session,
      requires_company_selection: membershipResolution !== null &&
        !membershipResolution.ok &&
        membershipResolution.code === "COMPANY_SELECTION_REQUIRED",
      session_company_id: membershipResolution?.ok ? membershipResolution.actor.companyId : null,
      employee: { id: profile.id, employee_code: profile.employee_code, username: profile.username }
    });
  } catch (error) {
    console.error("employee-login error", error);
    return respond({ error: "حدث خطأ غير متوقع" }, 500);
  }
});
