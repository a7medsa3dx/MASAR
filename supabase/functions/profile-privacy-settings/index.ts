import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const VISIBILITY_VALUES = new Set(["private", "company", "connections", "public"]);
const CONNECTION_POLICIES = new Set(["nobody", "company_only", "any_teamhub_user"]);
const ALLOWED_FIELDS = new Set(["discoverable", "headline", "profile_visibility", "connection_policy"]);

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
    if (Deno.env.get("TENANT_PROFILE_PRIVACY_ENABLED") !== "true") {
      return respond({ code: "PROFILE_PRIVACY_NOT_ENABLED", error: "Profile privacy settings are not enabled yet." }, 403);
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
    const keys = Object.keys(body ?? {});
    const readOnly = keys.length === 1 && body.action === "read";
    if (!readOnly && (keys.length === 0 || keys.some(key => !ALLOWED_FIELDS.has(key)))) {
      return respond({ error: "Only profile privacy fields may be updated." }, 400);
    }
    if ("discoverable" in body && typeof body.discoverable !== "boolean") {
      return respond({ error: "Discoverability must be true or false." }, 400);
    }
    if ("headline" in body &&
        body.headline !== null &&
        (typeof body.headline !== "string" || body.headline.trim().length > 160)) {
      return respond({ error: "Headline must be 160 characters or fewer." }, 400);
    }
    if ("profile_visibility" in body &&
        (typeof body.profile_visibility !== "string" || !VISIBILITY_VALUES.has(body.profile_visibility))) {
      return respond({ error: "Invalid profile visibility setting." }, 400);
    }
    if ("connection_policy" in body &&
        (typeof body.connection_policy !== "string" || !CONNECTION_POLICIES.has(body.connection_policy))) {
      return respond({ error: "Invalid connection policy." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("profile-privacy-settings missing required environment variables");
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
    const profiles = admin.from("profiles");
    const query = readOnly ? profiles.select("discoverable, headline, profile_visibility, connection_policy") : profiles
      .update({
        ...("discoverable" in body ? { discoverable: body.discoverable } : {}),
        ...("headline" in body ? { headline: typeof body.headline === "string" ? body.headline.trim() : null } : {}),
        ...("profile_visibility" in body ? { profile_visibility: body.profile_visibility } : {}),
        ...("connection_policy" in body ? { connection_policy: body.connection_policy } : {}),
      })
      .select("discoverable, headline, profile_visibility, connection_policy");
    const { data: privacy, error: queryError } = await query
      .eq("id", authData.user.id)
      .eq("active", true)
      .eq("account_status", "active")
      .maybeSingle();

    if (queryError) {
      console.error("profile-privacy-settings query failed");
      return respond({ error: "Unable to load or save profile privacy settings." }, 500);
    }
    if (!privacy) {
      return respond({ code: "ACCOUNT_INACTIVE", error: "Active account was not found." }, 403);
    }

    return respond({ success: true, privacy });
  } catch (error) {
    console.error("profile-privacy-settings error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
