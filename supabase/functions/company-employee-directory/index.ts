import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import { resolveTenantActor } from "../_shared/tenant-auth.ts";
import { buildCompanyDirectory } from "../../../platform/company-directory.mjs";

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
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

async function fetchAllCompanyDirectoryMemberships(admin: any, companyId: string) {
  const rows: any[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await admin.from("company_memberships")
      .select("user_id, company_id, role, status, employee_code, display_name, job_title, employee_directory_consent")
      .eq("company_id", companyId)
      .eq("status", "active")
      .eq("employee_directory_consent", true)
      .order("user_id", { ascending: true })
      .range(offset, offset + 499);
    if (error) return { data: null, error };
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < 500) break;
  }
  return { data: rows, error: null };
}

async function fetchActiveDirectoryProfiles(admin: any, userIds: string[]) {
  const profiles: any[] = [];
  for (let offset = 0; offset < userIds.length; offset += 500) {
    const batch = userIds.slice(offset, offset + 500);
    const { data, error } = await admin.from("profiles")
      .select("id, username, full_name, avatar_url, active, account_status")
      .in("id", batch)
      .eq("active", true)
      .eq("account_status", "active");
    if (error) return { data: null, error };
    profiles.push(...(Array.isArray(data) ? data : []));
  }
  return { data: profiles, error: null };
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
    if (Deno.env.get("TENANT_COMPANY_DIRECTORY_ENABLED") !== "true") {
      return respond({ code: "COMPANY_DIRECTORY_NOT_ENABLED", error: "Company directory is not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const rawBody = await readLimitedRequestBody(req, 4096);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return respond({ error: "Invalid JSON body." }, 400); }
    let requestedCompanyId: string | null = null;
    if (body.company_id !== undefined && body.company_id !== null) {
      if (typeof body.company_id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.company_id)) {
        return respond({ code: "COMPANY_ACCESS_DENIED", error: "Invalid company selection." }, 400);
      }
      requestedCompanyId = body.company_id;
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-employee-directory missing required environment variables");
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
    const resolution = await resolveTenantActor(admin, authData.user.id, requestedCompanyId);
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409
        : resolution.code === "AUTH_REQUIRED" ? 401 : 403;
      return respond({ code: resolution.code, error: "An active company membership is required." }, status);
    }

    const [companyResult, membershipResult] = await Promise.all([
      admin.from("companies")
        .select("id, name, status")
        .eq("id", resolution.actor.companyId)
        .eq("status", "active")
        .maybeSingle(),
      fetchAllCompanyDirectoryMemberships(admin, resolution.actor.companyId),
    ]);
    if (companyResult.error || membershipResult.error) {
      console.error("company-employee-directory source lookup failed");
      return respond({ error: "Unable to load the company directory." }, 500);
    }
    if (!companyResult.data) {
      return respond({ code: "COMPANY_ACCESS_DENIED", error: "Company is not active." }, 403);
    }

    const memberships = Array.isArray(membershipResult.data) ? membershipResult.data : [];
    const userIds = [...new Set(memberships
      .map((membership) => membership.user_id)
      .filter((id): id is string => typeof id === "string"))];

    const profileResult = await fetchActiveDirectoryProfiles(admin, userIds);
    if (profileResult.error) {
      console.error("company-employee-directory identity lookup failed");
      return respond({ error: "Unable to load the company directory." }, 500);
    }

    const profilesById = Object.fromEntries(
      (Array.isArray(profileResult.data) ? profileResult.data : [])
        .filter((profile) => typeof profile.id === "string")
        .map((profile) => [profile.id, profile]),
    );
    const directory = buildCompanyDirectory({
      actor: {
        userId: resolution.actor.userId,
        accountStatus: resolution.actor.accountStatus,
        companyId: resolution.actor.companyId,
        membershipStatus: resolution.actor.membershipStatus,
        role: resolution.actor.role,
      },
      company: companyResult.data,
      memberships,
      profilesById,
    });
    if (!directory.ok) {
      return respond({ error: "Unable to verify the company directory context." }, 403);
    }

    return respond({
      success: true,
      company_id: directory.company_id,
      employees: directory.employees,
    });
  } catch (error) {
    console.error("company-employee-directory error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
