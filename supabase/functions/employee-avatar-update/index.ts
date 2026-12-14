import { createClient } from "npm:@supabase/supabase-js@2";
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
    if (Deno.env.get("TENANT_PROFILE_AVATAR_ENABLED") !== "true") {
      return respond({ code: "PROFILE_AVATAR_NOT_ENABLED", error: "Profile avatar updates are not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("employee-avatar-update missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }

    const rawBody = await readLimitedRequestBody(req, 4096);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return respond({ error: "Invalid JSON body." }, 400); }
    const avatarUrl = body.avatar_url;
    if (avatarUrl !== null && typeof avatarUrl !== "string") {
      return respond({ error: "Invalid avatar URL." }, 400);
    }
    if (typeof avatarUrl === "string") {
      if (avatarUrl.length > 2048) return respond({ error: "Avatar URL is too long." }, 400);
      let candidate: URL;
      try {
        candidate = new URL(avatarUrl);
      } catch {
        return respond({ error: "Invalid avatar URL." }, 400);
      }
      const expectedOrigin = new URL(url).origin;
      const expectedPath = `/storage/v1/object/public/company-media/profiles/${authData.user.id}/avatar.`;
      if (candidate.protocol !== "https:" || candidate.origin !== expectedOrigin ||
          !candidate.pathname.startsWith(expectedPath) ||
          !/^[a-z0-9]{1,10}$/.test(candidate.pathname.slice(expectedPath.length)) ||
          candidate.search || candidate.hash) {
        return respond({ error: "Avatar must be a public company-media image owned by this account." }, 400);
      }
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id, active, account_status")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (profileError) {
      console.error("employee-avatar-update profile lookup failed", profileError);
      return respond({ error: "Unable to verify account status." }, 500);
    }
    if (!profile || profile.active !== true || profile.account_status !== "active") {
      return respond({ code: "ACCOUNT_INACTIVE", error: "Account access is suspended." }, 403);
    }

    const { error: updateError } = await admin.from("profiles")
      .update({ avatar_url: avatarUrl })
      .eq("id", authData.user.id);
    if (updateError) {
      console.error("employee-avatar-update save failed", updateError);
      return respond({ error: "Unable to save profile photo." }, 500);
    }

    return respond({ success: true, avatar_url: avatarUrl });
  } catch (error) {
    console.error("employee-avatar-update error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
