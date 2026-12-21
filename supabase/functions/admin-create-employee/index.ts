import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { isStrongPassword, requireTenantRole, resolveTenantActor } from "../_shared/tenant-auth.ts";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://masar-web.pages.dev",
  "https://el-lithy-group.pages.dev",
]);

async function rollbackCreatedUser(admin: { from(table: string): any; auth: { admin: { deleteUser(userId: string): Promise<{ error: unknown | null }> } } }, userId: string) {
  const { error: profileCleanupError } = await admin.from("profiles").delete().eq("id", userId);
  const { error: authCleanupError } = await admin.auth.admin.deleteUser(userId);
  if (profileCleanupError || authCleanupError) {
    console.error("admin-create-employee rollback incomplete", userId);
    return false;
  }
  return true;
}

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin) || origin === allowStagingPreviewOrigin(name => Deno.env.get(name))) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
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
      console.error("admin-create-employee missing required environment variables");
      return respond({ error: "تعذر إعداد خدمة إنشاء الموظف" }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user || authData.user.is_anonymous === true) {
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
    const {
      employee_code: rawEmployeeCode,
      full_name,
      username: rawUsername,
      password,
      company_id,
    } = body;

    const employee_code = typeof rawEmployeeCode === "string"
      ? rawEmployeeCode.trim().toUpperCase()
      : "";

    if (
      (company_id !== undefined && company_id !== null &&
        (typeof company_id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company_id))) ||
      typeof employee_code !== "string" ||
      !/^[A-Z0-9_-]{3,20}$/.test(employee_code) ||
      typeof full_name !== "string" ||
      !full_name.trim() ||
      full_name.trim().length > 100 ||
      typeof rawUsername !== "string" || !/^[a-z0-9._-]{3,30}$/.test(rawUsername.trim().toLowerCase()) ||
      !isStrongPassword(password)
    ) {
      return respond({ error: "تأكد من كود الموظف والاسم واسم المستخدم وكلمة المرور (8 أحرف على الأقل، وحرف كبير ورقم)" }, 400);
    }

    const username = String(rawUsername).trim().toLowerCase();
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
    if ((typeof company_id === "string" && actor.companyId !== company_id) ||
        !requireTenantRole(actor, ["owner", "admin"])) {
      return respond({ error: "غير مسموح إلا لمالك الشركة أو مديرها" }, 403);
    }

    // Keep the legacy global profile-code check until all frontend code reads
    // are migrated from profiles.employee_code to company_memberships.employee_code.
    const [existingGlobalCode, existingCompanyCode, existingUsername] = await Promise.all([
      admin.from("profiles").select("id").eq("employee_code", employee_code).maybeSingle(),
      admin.from("company_memberships").select("id")
        .eq("company_id", actor.companyId).eq("employee_code", employee_code).maybeSingle(),
      admin.from("profiles").select("id").eq("username", username).maybeSingle(),
    ]);

    if (existingGlobalCode.error || existingCompanyCode.error || existingUsername.error) {
      return respond({ error: "تعذر التحقق من بيانات الحساب" }, 500);
    }
    if (existingCompanyCode.data || existingGlobalCode.data) {
      return respond({ error: "كود الموظف مسجل بالفعل" }, 409);
    }
    if (existingUsername.data) {
      return respond({ error: "اسم المستخدم مستخدم بالفعل، اختر اسمًا آخر" }, 409);
    }

    // Confirm the same authority again after duplicate checks and before the
    // first side effect. A stale role must not create an account.
    const currentActor = await resolveTenantActor(admin, authData.user.id, actor.companyId);
    if (!currentActor.ok || currentActor.actor.companyId !== actor.companyId ||
        !requireTenantRole(currentActor.actor, ["owner", "admin"])) {
      return respond({ code: "COMPANY_ACCESS_DENIED", error: "Company access changed. Refresh and try again." }, 403);
    }

    // Auth identity email is stable and independent of a company employee code.
    const authEmail = `${crypto.randomUUID()}@login.teamhub-pro.example.com`;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: authEmail,
      password,
      email_confirm: true,
      user_metadata: { employee_code },
    });
    if (createError || !created.user) {
      console.error("admin-create-employee create user error", createError);
      return respond({ error: "تعذر إنشاء الحساب. تأكد أن الحساب غير موجود بالفعل." }, 400);
    }

    const { error: profileError } = await admin.from("profiles").insert({
      id: created.user.id,
      employee_code,
      username,
      auth_email: authEmail,
      full_name: full_name.trim(),
      role: "employee",
      active: true,
    });

    if (profileError) {
      const cleaned = await rollbackCreatedUser(admin, created.user.id);
      if (!cleaned) return respond({ code: "EMPLOYEE_CREATION_UNCONFIRMED",
        error: "Account cleanup could not be confirmed. Review before trying again." }, 500);
      if (profileError.code === "23505") {
        return respond({ error: "اسم المستخدم أو كود الموظف مستخدم بالفعل" }, 409);
      }
      console.error("admin-create-employee profile insert error", profileError);
      return respond({ error: "تعذر حفظ بيانات الموظف. لم يكتمل إنشاء الحساب." }, 400);
    }

    const { error: membershipError } = await admin.from("company_memberships").insert({
      company_id: actor.companyId,
      user_id: created.user.id,
      employee_code,
      display_name: full_name.trim(),
      job_title: null,
      role: "member",
      status: "active",
      joined_at: new Date().toISOString(),
    });

    if (membershipError) {
      const cleaned = await rollbackCreatedUser(admin, created.user.id);
      if (!cleaned) return respond({ code: "EMPLOYEE_CREATION_UNCONFIRMED",
        error: "Account cleanup could not be confirmed. Review before trying again." }, 500);
      if (membershipError.code === "23505") {
        return respond({ error: "كود الموظف مستخدم بالفعل داخل الشركة" }, 409);
      }
      console.error("admin-create-employee membership insert error", membershipError);
      return respond({ error: "تعذر ربط الموظف بالشركة. لم يكتمل إنشاء الحساب." }, 400);
    }

    return respond({
      success: true,
      message: "تم إنشاء حساب الموظف وربطه بالشركة بنجاح",
      employee_id: created.user.id,
      employee_code,
      username,
      company_id: actor.companyId,
    });
  } catch (error) {
    console.error("admin-create-employee error", error);
    return respond({ error: "حدث خطأ غير متوقع" }, 500);
  }
});
