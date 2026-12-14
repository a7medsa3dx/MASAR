import { createClient } from "npm:@supabase/supabase-js@2";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { resolveTenantActor } from "../_shared/tenant-auth.ts";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);

async function readLimitedRequestBody(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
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
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    // Parse and bound untrusted input before making privileged database queries.
    const rawBody = await readLimitedRequestBody(req, 4096);
    if (rawBody === null) {
      return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "Invalid JSON body." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-context missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("active, account_status")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (profileError) throw new Error("Unable to verify global account status");
    if (profile?.active !== true || profile?.account_status !== "active") {
      return respond({ code: "ACCOUNT_INACTIVE", error: "Account access is suspended." }, 403);
    }

    const { data: memberships, error: membershipError } = await admin
      .from("company_memberships")
      .select("company_id, role, status, employee_code, display_name, job_title")
      .eq("user_id", authData.user.id)
      .eq("status", "active");
    if (membershipError) throw new Error("Unable to load active company memberships");

    const activeMemberships = Array.isArray(memberships) ? memberships : [];
    // A user must have one unambiguous active company role. Multiple active
    // membership rows for the same company must not create duplicate picker
    // entries or allow the UI to guess which role applies.
    const membershipCompanyIds = activeMemberships
      .map((membership) => membership.company_id)
      .filter((id): id is string => typeof id === "string");
    if (new Set(membershipCompanyIds).size !== membershipCompanyIds.length) {
      return respond({
        code: "COMPANY_MEMBERSHIP_CONFLICT",
        error: "Your company membership needs administrator review.",
      }, 409);
    }

    const companyIds = [...new Set(activeMemberships
      .map((membership) => membership.company_id)
      .filter((id): id is string => typeof id === "string"))];

    const { data: companies, error: companyError } = companyIds.length
      ? await admin.from("companies")
        .select("id, name, slug, status")
        .in("id", companyIds)
        .eq("status", "active")
      : { data: [], error: null };
    if (companyError) throw new Error("Unable to load active companies");

    const activeCompanies = Array.isArray(companies) ? companies : [];
    const availableCompanies = activeMemberships.flatMap((membership) => {
      const company = activeCompanies.find((item) => item.id === membership.company_id);
      if (!company) return [];
      return [{
        id: company.id,
        name: company.name,
        slug: company.slug,
        role: membership.role,
        employee_code: membership.employee_code ?? null,
        display_name: membership.display_name ?? null,
        job_title: membership.job_title ?? null,
      }];
    });

    if (availableCompanies.length === 0) {
      return respond({ code: "NO_ACTIVE_MEMBERSHIP", error: "No active company membership was found." }, 403);
    }

    let requestedCompanyId: string | null = null;
    if (body.company_id !== undefined && body.company_id !== null) {
      if (typeof body.company_id !== "string" || !body.company_id.trim()) {
        return respond({ code: "COMPANY_ACCESS_DENIED", error: "Invalid company selection." }, 400);
      }
      requestedCompanyId = body.company_id.trim();
    }

    if (requestedCompanyId && !availableCompanies.some((company) => company.id === requestedCompanyId)) {
      return respond({ code: "COMPANY_ACCESS_DENIED", error: "You do not have access to this company." }, 403);
    }

    if (!requestedCompanyId && availableCompanies.length > 1) {
      return respond({
        code: "COMPANY_SELECTION_REQUIRED",
        requires_company_selection: true,
        companies: availableCompanies,
      }, 409);
    }

    const companyId = requestedCompanyId ?? availableCompanies[0].id;
    const resolution = await resolveTenantActor(admin, authData.user.id, companyId);
    if (!resolution.ok) {
      const status = resolution.code === "AUTH_REQUIRED" ? 401 : 403;
      return respond({ code: resolution.code, error: "Unable to resolve an active company session." }, status);
    }

    const selectedCompany = availableCompanies.find((company) => company.id === resolution.actor.companyId);
    if (!selectedCompany) {
      return respond({ code: "COMPANY_ACCESS_DENIED", error: "Selected company is not available." }, 403);
    }

    const { data: workspaceSettings, error: settingsError } = await admin
      .from("company_workspace_settings")
      .select("address, latitude, longitude, allowed_radius_m, grace_minutes, break_minutes, timezone, work_start, work_end, manager_logo_url, employee_logo_url, late_check_in_enabled, late_check_in_amount, early_check_out_enabled, early_check_out_amount, daily_report_deduction_enabled, daily_report_activation_date, daily_report_deduction_amount")
      .eq("company_id", resolution.actor.companyId)
      .maybeSingle();
    if (settingsError) throw new Error("Unable to load selected company settings");
    if (!workspaceSettings) {
      return respond({ code: "COMPANY_SETTINGS_NOT_READY", error: "Company settings have not been migrated yet." }, 409);
    }

    return respond({
      success: true,
      actor: {
        user_id: resolution.actor.userId,
        company_id: resolution.actor.companyId,
        role: resolution.actor.role,
        employee_code: resolution.actor.employeeCode,
      },
      company: selectedCompany,
      company_settings: workspaceSettings,
      available_companies: availableCompanies,
    });
  } catch (error) {
    console.error("company-context error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
