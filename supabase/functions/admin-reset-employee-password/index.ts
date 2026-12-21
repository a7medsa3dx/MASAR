import { createClient } from "npm:@supabase/supabase-js@2";
import {
  canResetCompanyMemberPassword,
  isStrongPassword,
  requireTenantRole,
  resolveTenantActor,
} from "../_shared/tenant-auth.ts";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://masar-web.pages.dev",
  "https://el-lithy-group.pages.dev",
]);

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
    if (Deno.env.get("TENANT_MEMBER_ADMIN_ENABLED") !== "true") {
      return respond({ code: "MEMBER_ADMINISTRATION_NOT_ENABLED", error: "Company member administration is not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "يجب تسجيل دخول المدير أولاً" }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("admin-reset-employee-password missing required environment variables");
      return respond({ error: "تعذر إعداد خدمة تغيير كلمة المرور" }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) {
      return respond({ code: "AUTH_REQUIRED", error: "جلسة الدخول غير صالحة" }, 401);
    }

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
    const { company_id, employee_id, new_password } = body;
    if (
      (company_id !== undefined && company_id !== null &&
        (typeof company_id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company_id))) ||
      typeof employee_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employee_id) ||
      !isStrongPassword(new_password)
    ) {
      return respond({ error: "تأكد من اختيار الموظف وأن كلمة المرور يجب أن تحتوي على 8 أحرف على الأقل وحرف كبير ورقم" }, 400);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const actorResolution = await resolveTenantActor(
      admin,
      authData.user.id,
      typeof company_id === "string" ? company_id : null,
    );
    if (!actorResolution.ok) {
      const status = actorResolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({ code: actorResolution.code, error: "الحساب أو عضوية الشركة غير نشطة أو غير مصرح بها" }, status);
    }

    const actor = actorResolution.actor;
    if (!requireTenantRole(actor, ["owner", "admin"])) {
      return respond({ error: "غير مسموح إلا لمالك الشركة أو مديرها" }, 403);
    }

    const { data: targetMembership, error: targetError } = await admin
      .from("company_memberships")
      .select("company_id, user_id, role, status")
      .eq("company_id", actor.companyId)
      .eq("user_id", employee_id)
      .maybeSingle();

    if (targetError) {
      console.error("admin-reset-employee-password membership lookup error", targetError);
      return respond({ error: "تعذر التحقق من عضوية الموظف" }, 500);
    }

    if (!targetMembership || !canResetCompanyMemberPassword(actor, targetMembership)) {
      return respond({ error: "الموظف غير موجود ضمن شركتك أو لا تملك صلاحية تغيير كلمة مروره" }, 404);
    }

    const targetResolution = await resolveTenantActor(admin, targetMembership.user_id, actor.companyId);
    if (!targetResolution.ok || targetResolution.actor.role !== "member") {
      return respond({ error: "لا يمكن تغيير كلمة مرور هذا الحساب" }, 403);
    }

    const { error: updateError } = await admin.auth.admin.updateUserById(
      targetMembership.user_id,
      { password: new_password },
    );
    if (updateError) {
      console.error("admin-reset-employee-password update error", updateError);
      return respond({ error: "تعذر تغيير كلمة المرور" }, 400);
    }

    return respond({ success: true, message: "تم تغيير كلمة مرور الموظف بنجاح" });
  } catch (error) {
    console.error("admin-reset-employee-password error", error);
    return respond({ error: "حدث خطأ غير متوقع" }, 500);
  }
});
