import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { requireTenantRole, resolveTenantActor } from "../_shared/tenant-auth.ts";
import { companyMemberRevision } from "../../../platform/company-member-revision.mjs";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);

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
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (Deno.env.get("TENANT_MEMBER_MANAGEMENT_ENABLED") !== "true") {
      return respond({ code: "MEMBER_MANAGEMENT_NOT_ENABLED", error: "Company member management is not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("admin-update-company-member missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) {
      return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "Invalid JSON body." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const { company_id, employee_id, display_name, job_title, active } = body;
    const expectedRevision = companyMemberRevision(body.expected_revision);
    if (
      typeof company_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company_id) ||
      typeof employee_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employee_id) ||
      typeof display_name !== "string" ||
      !display_name.trim() ||
      display_name.trim().length > 100 ||
      (job_title !== null && job_title !== undefined &&
        (typeof job_title !== "string" || job_title.trim().length > 100)) ||
      typeof active !== "boolean" ||
      (Object.hasOwn(body, "expected_revision") && !expectedRevision)
    ) {
      return respond({ error: "Invalid employee profile details." }, 400);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const resolution = await resolveTenantActor(
      admin,
      authData.user.id,
      company_id,
    );
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({ code: resolution.code, error: "Active company membership is required." }, status);
    }

    const actor = resolution.actor;
    if (actor.companyId !== company_id || !requireTenantRole(actor, ["owner", "admin"]) || actor.userId === employee_id) {
      return respond({ error: "Only a company owner/admin can manage another employee." }, 403);
    }

    const { data: target, error: targetError } = await admin.from("company_memberships")
      .select("company_id, user_id, role, status, updated_at")
      .eq("company_id", actor.companyId)
      .eq("user_id", employee_id)
      .maybeSingle();
    if (targetError) {
      console.error("admin-update-company-member target lookup failed", targetError);
      return respond({ error: "Unable to verify employee membership." }, 500);
    }
    if (!target || target.company_id !== actor.companyId || target.user_id !== employee_id ||
        target.role !== "member" || !["active", "suspended"].includes(target.status) ||
        !companyMemberRevision(target.updated_at)) {
      return respond({ error: "Employee is not an active or suspended member of this company." }, 404);
    }

    if (expectedRevision && target.updated_at !== expectedRevision) {
      return respond({ code: "MEMBERSHIP_CHANGED", error: "Employee details changed. Refresh before saving." }, 409);
    }

    const { data: targetProfile, error: targetProfileError } = await admin.from("profiles")
      .select("id, account_status, active")
      .eq("id", employee_id)
      .maybeSingle();
    if (targetProfileError) {
      console.error("admin-update-company-member account lookup failed", targetProfileError);
      return respond({ error: "Unable to verify employee account status." }, 500);
    }
    if (!targetProfile || targetProfile.id !== employee_id) return respond({ error: "Employee account was not found." }, 404);
    if (active && (targetProfile.account_status !== "active" || targetProfile.active !== true)) {
      return respond({ code: "ACCOUNT_INACTIVE", error: "A globally suspended account cannot be activated through a company membership." }, 409);
    }

    // Recheck the actor before committing a stale request. The conditional
    // write below also refuses a changed target; isolated staging is still
    // required before this default-off workflow can be enabled.
    const currentActor = await resolveTenantActor(admin, authData.user.id, company_id);
    if (!currentActor.ok || currentActor.actor.companyId !== actor.companyId ||
        !requireTenantRole(currentActor.actor, ["owner", "admin"])) {
      return respond({ code: "COMPANY_ACCESS_DENIED", error: "Company permissions changed. Reload and try again." }, 403);
    }

    const { data: updated, error: updateError } = await admin.from("company_memberships")
      .update({
        display_name: display_name.trim(),
        job_title: typeof job_title === "string" && job_title.trim() ? job_title.trim() : null,
        status: active ? "active" : "suspended",
        updated_at: new Date(Math.max(Date.now(), Date.parse(target.updated_at) + 1)).toISOString(),
      })
      .eq("company_id", actor.companyId)
      .eq("user_id", employee_id)
      .eq("status", target.status)
      .eq("role", "member")
      .eq("updated_at", target.updated_at)
      .select("user_id, company_id, display_name, job_title, status, updated_at")
      .maybeSingle();

    if (updateError) {
      console.error("admin-update-company-member save failed", updateError);
      return respond({ error: "Unable to save employee membership details." }, 500);
    }
    if (!updated) return respond({ code: "MEMBERSHIP_CHANGED", error: "Employee membership changed. Reload and try again." }, 409);

    if (!companyMemberRevision(updated.updated_at) || updated.updated_at === target.updated_at) {
      return respond({ code: "MEMBERSHIP_CONFIRMATION_UNAVAILABLE", error: "Refresh before saving again." }, 500);
    }
    return respond({ success: true, employee: updated });
  } catch (error) {
    console.error("admin-update-company-member error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
