import { createClient } from "npm:@supabase/supabase-js@2";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { resolveTenantActor } from "../_shared/tenant-auth.ts";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://masar-web.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const stagingOrigin = allowStagingPreviewOrigin(name => Deno.env.get(name));
if (stagingOrigin) ALLOWED_ORIGINS.add(stagingOrigin);

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "طريقة الطلب غير مسموحة" }, 405);
    if (Deno.env.get("TENANT_USERNAME_UPDATE_ENABLED") !== "true") {
      return respond({ code: "USERNAME_UPDATE_NOT_ENABLED", error: "Username updates are not enabled until the tenant identity cutover is complete." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return respond({ code: "AUTH_REQUIRED", error: "سجّل الدخول أولاً" }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("employee-account-update missing required environment variables");
      return respond({ error: "تعذر إعداد خدمة تحديث الحساب" }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) return respond({ code: "AUTH_REQUIRED", error: "جلسة الدخول غير صالحة" }, 401);

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) {
      return respond({ code: "REQUEST_TOO_LARGE", error: "حجم الطلب أكبر من المسموح" }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "بيانات الطلب غير صالحة" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "بيانات الطلب غير صالحة" }, 400);
    }
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    const companyId = body.company_id;
    if (
      !/^[a-z0-9._-]{3,30}$/.test(username) ||
      (companyId !== undefined && companyId !== null &&
        (typeof companyId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)))
    ) {
      return respond({ error: "اسم المستخدم غير صالح أو اختيار الشركة غير صحيح" }, 400);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const resolution = await resolveTenantActor(
      admin,
      authData.user.id,
      typeof companyId === "string" ? companyId : null,
    );
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({ code: resolution.code, error: "الحساب أو عضوية الشركة غير نشطة" }, status);
    }

    const { data: existing, error: lookupError } = await admin.from("profiles")
      .select("id")
      .eq("username", username)
      .neq("id", authData.user.id)
      .maybeSingle();
    if (lookupError) return respond({ error: "تعذر التحقق من اسم المستخدم" }, 500);
    if (existing) return respond({ error: "اسم المستخدم مستخدم بالفعل، اختر اسمًا آخر" }, 409);

    const { error: saveError } = await admin.from("profiles")
      .update({ username })
      .eq("id", authData.user.id);
    if (saveError) {
      if (saveError.code === "23505") return respond({ error: "اسم المستخدم مستخدم بالفعل، اختر اسمًا آخر" }, 409);
      console.error("employee-account-update save error", saveError);
      return respond({ error: "تعذر حفظ اسم المستخدم" }, 500);
    }

    return respond({
      success: true,
      username,
      company_id: resolution.actor.companyId,
      message: "تم تحديث اسم المستخدم بنجاح",
    });
  } catch (error) {
    console.error("employee-account-update error", error);
    return respond({ error: "حدث خطأ غير متوقع" }, 500);
  }
});
