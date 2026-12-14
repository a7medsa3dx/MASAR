import { createClient } from "npm:@supabase/supabase-js@2";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { normalizeCompanyLeaveDays } from "../_shared/company-leave-record-input.mjs";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import { requireTenantRole, resolveTenantActor } from "../_shared/tenant-auth.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

function validSettings(value: unknown): value is {
  monthly_leave_limit: number;
  annual_leave_allowance: number;
  max_consecutive_annual_days: number;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const settings = value as Record<string, unknown>;
  return Number.isInteger(settings.monthly_leave_limit) &&
    Number(settings.monthly_leave_limit) >= 0 &&
    Number(settings.monthly_leave_limit) <= 31 &&
    Number.isInteger(settings.annual_leave_allowance) &&
    Number(settings.annual_leave_allowance) >= 0 &&
    Number(settings.annual_leave_allowance) <= 366 &&
    Number.isInteger(settings.max_consecutive_annual_days) &&
    Number(settings.max_consecutive_annual_days) >= 1 &&
    Number(settings.max_consecutive_annual_days) <= 31;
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
    if (Deno.env.get("TENANT_LEAVE_SETTINGS_ENABLED") !== "true") {
      return respond({ code: "TENANT_LEAVE_SETTINGS_NOT_ENABLED", error: "Company leave settings are not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-member-leave-settings missing environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return respond({ error: "Invalid JSON body." }, 400); }
    const { action, company_id, employee_id, settings, leave_id, days } = body;
    if (action !== "read" && action !== "save" && action !== "approve_days" && action !== "cancel_day") {
      return respond({ error: "Invalid company, employee, action or leave settings." }, 400);
    }
    const isMutation = action === "approve_days" || action === "cancel_day";
    if (isMutation && Deno.env.get("TENANT_LEAVE_RECORD_MUTATIONS_ENABLED") !== "true") {
      return respond({ code: "TENANT_LEAVE_RECORD_MUTATIONS_NOT_ENABLED", error: "Company leave record changes are not enabled yet." }, 403);
    }
    const leaveDays = action === "approve_days" ? normalizeCompanyLeaveDays(days) : null;
    if (
      typeof company_id !== "string" || !UUID.test(company_id) ||
      (action !== "cancel_day" && (typeof employee_id !== "string" || !UUID.test(employee_id))) ||
      (action === "cancel_day" && (typeof leave_id !== "string" || !UUID.test(leave_id))) ||
      (action === "approve_days" && !leaveDays) ||
      (action === "save" && !validSettings(settings))
    ) return respond({ error: "Invalid company, employee, action or leave settings." }, 400);
    const leaveSettings = settings as {
      monthly_leave_limit: number;
      annual_leave_allowance: number;
      max_consecutive_annual_days: number;
    };

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user || authData.user.is_anonymous === true) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const resolution = await resolveTenantActor(admin, authData.user.id, company_id);
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({ code: resolution.code, error: "An active company membership is required." }, status);
    }
    const actor = resolution.actor;
    if (!requireTenantRole(actor, ["owner", "admin"])) {
      return respond({ error: "Only a company owner/admin can manage employee leave settings." }, 403);
    }

    if (action === "cancel_day") {
      const { data, error } = await admin.rpc("cancel_company_approved_leave_day", {
        p_actor: actor.userId, p_company: actor.companyId, p_day_id: leave_id,
      });
      if (error?.code === "42501") return respond({ error: "Company leave change unavailable." }, 403);
      if (error?.code === "PT409") return respond({ error: "Calendar and request state did not match." }, 409);
      if (error) {
        console.error("company-member-leave-settings cancel failed", error.code);
        return respond({ error: "Unable to cancel company leave." }, 500);
      }
      if (data === null) return respond({ code: "LEAVE_NOT_FOUND", error: "Leave record not found." }, 404);
      if (typeof data !== "string" || data !== String(leave_id).toLowerCase()) {
        return respond({ error: "Unable to confirm company leave cancellation." }, 500);
      }
      return respond({ success: true, company_id: actor.companyId, leave_id: data });
    }
    if (typeof employee_id !== "string") return respond({ error: "Invalid employee." }, 400);

    const { data: target, error: targetError } = await admin.from("company_memberships")
      .select("company_id,user_id,role,status")
      .eq("company_id", actor.companyId)
      .eq("user_id", employee_id)
      .maybeSingle();
    if (targetError) {
      console.error("company-member-leave-settings membership lookup failed", targetError);
      return respond({ error: "Unable to verify employee membership." }, 500);
    }
    if (!target || target.company_id !== actor.companyId ||
      target.role !== "member" || !["active", "suspended"].includes(target.status)) {
      return respond({ error: "Employee is not a member of this company." }, 404);
    }

    if (action === "approve_days" && leaveDays) {
      if (target.status !== "active") return respond({ error: "Employee membership is not active." }, 409);
      const { data, error } = await admin.rpc("record_company_manual_leave_days", {
        p_actor: actor.userId, p_company: actor.companyId, p_employee: employee_id, p_days: leaveDays,
      });
      if (error?.code === "42501") return respond({ error: "Company leave change unavailable." }, 403);
      if (error?.code === "22023") return respond({ error: "Invalid company leave dates." }, 400);
      if (error?.code === "PT409") {
        return respond({ code: "LEAVE_POLICY_CONFLICT", error: "A date is already recorded or exceeds leave policy. No dates were added." }, 409);
      }
      if (error || data !== leaveDays.length) {
        console.error("company-member-leave-settings approve failed", error?.code);
        return respond({ error: "Unable to confirm company leave approval." }, 500);
      }
      return respond({ success: true, company_id: actor.companyId, employee_id, approved_count: data });
    }

    if (action === "read") {
      const { data, error } = await admin.from("employee_leave_settings")
        .select("monthly_leave_limit,annual_leave_allowance,max_consecutive_annual_days")
        .eq("company_id", actor.companyId)
        .eq("employee_id", employee_id)
        .maybeSingle();
      if (error) {
        console.error("company-member-leave-settings read failed", error);
        return respond({ error: "Unable to load company leave settings. Verify the reviewed tenant schema is present." }, 500);
      }
      return respond({
        success: true,
        company_id: actor.companyId,
        employee_id,
        settings: data ?? {
          monthly_leave_limit: 4,
          annual_leave_allowance: 9,
          max_consecutive_annual_days: 3,
        },
      });
    }

    if (action !== "save") return respond({ error: "Invalid action." }, 400);
    const { data, error } = await admin.from("employee_leave_settings").upsert({
      company_id: actor.companyId,
      employee_id,
      monthly_leave_limit: leaveSettings.monthly_leave_limit,
      annual_leave_allowance: leaveSettings.annual_leave_allowance,
      max_consecutive_annual_days: leaveSettings.max_consecutive_annual_days,
      updated_by: actor.userId,
      updated_at: new Date().toISOString(),
    }, { onConflict: "company_id,employee_id" })
      .select("monthly_leave_limit,annual_leave_allowance,max_consecutive_annual_days")
      .single();
    if (error) {
      console.error("company-member-leave-settings save failed", error);
      return respond({ error: "Unable to save company leave settings. Verify the reviewed tenant schema and composite key are present." }, 500);
    }
    return respond({ success: true, company_id: actor.companyId, employee_id, settings: data });
  } catch (error) {
    console.error("company-member-leave-settings error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
