import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import { resolveTenantActor } from "../_shared/tenant-auth.ts";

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

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (Deno.env.get("TENANT_DIRECTORY_CONSENT_ENABLED") !== "true") {
      return respond({ code: "DIRECTORY_CONSENT_NOT_ENABLED", error: "Directory privacy settings are not enabled yet." }, 403);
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
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const companyId = body?.company_id;
    const consent = body?.employee_directory_consent;
    if (typeof consent !== "boolean" ||
        (companyId !== undefined && companyId !== null &&
          (typeof companyId !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)))) {
      return respond({ error: "Invalid directory privacy settings." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("employee-directory-consent missing required environment variables");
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
    const resolution = await resolveTenantActor(
      admin,
      authData.user.id,
      typeof companyId === "string" ? companyId : null,
    );
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409
        : resolution.code === "AUTH_REQUIRED" ? 401 : 403;
      return respond({ code: resolution.code, error: "An active company membership is required." }, status);
    }

    const { data: updated, error: updateError } = await admin.from("company_memberships")
      .update({
        employee_directory_consent: consent,
        updated_at: new Date().toISOString(),
      })
      .eq("company_id", resolution.actor.companyId)
      .eq("user_id", authData.user.id)
      .eq("status", "active")
      .select("company_id, employee_directory_consent")
      .maybeSingle();

    if (updateError) {
      console.error("employee-directory-consent update failed");
      return respond({ error: "Unable to save directory privacy settings." }, 500);
    }
    if (!updated) {
      return respond({ code: "MEMBERSHIP_CHANGED", error: "Active company membership was not found." }, 409);
    }

    return respond({
      success: true,
      company_id: updated.company_id,
      employee_directory_consent: updated.employee_directory_consent === true,
    });
  } catch (error) {
    console.error("employee-directory-consent error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
