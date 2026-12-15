import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";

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

function slugify(value: string) {
  const normalized = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const slug = normalized.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 54);
  return slug || "workspace";
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
    // Company creation stays disabled until operational company_id/RLS/RPC cutover is complete.
    if (Deno.env.get("TENANT_COMPANY_CREATION_ENABLED") !== "true") {
      return respond({ code: "COMPANY_CREATION_NOT_ENABLED", error: "Workspace creation is not enabled yet." }, 403);
    }

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-create missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    if (authData.user.is_anonymous === true || !authData.user.email_confirmed_at) return respond({ code: "EMAIL_NOT_VERIFIED", error: "Verify your account before creating a workspace." }, 403);

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return respond({ error: "Invalid JSON body." }, 400); }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const requestedSlug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    if (name.length < 2 || name.length > 100) return respond({ error: "Company name must be between 2 and 100 characters." }, 400);
    if (requestedSlug && !/^[a-z0-9][a-z0-9-]{1,62}$/.test(requestedSlug)) {
      return respond({ error: "Workspace slug must use 2–63 lowercase letters, numbers, or hyphens." }, 400);
    }
    const baseSlug = slugify(name);
    const slug = requestedSlug || (baseSlug === "workspace"
      ? `workspace-${crypto.randomUUID().slice(0, 6)}`
      : baseSlug);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id, full_name, active, account_status")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (profileError) {
      console.error("company-create profile lookup failed", profileError);
      return respond({ error: "Unable to verify account status." }, 500);
    }
    if (!profile || profile.active !== true || profile.account_status !== "active") {
      return respond({ code: "ACCOUNT_INACTIVE", error: "Only active accounts can create a workspace." }, 403);
    }

    const { data: bootstrap, error: bootstrapError } = await admin.rpc("create_company_workspace", {
      p_user_id: authData.user.id,
      p_name: name,
      p_slug: slug,
      p_display_name: profile.full_name,
    });

    if (bootstrapError || !bootstrap?.company || !bootstrap?.membership) {
      if (bootstrapError?.code === "23505") {
        return respond({ code: "SLUG_TAKEN", error: "This workspace address is already in use." }, 409);
      }
      if (bootstrapError?.code === "42501") {
        return respond({ code: "ACCOUNT_INACTIVE", error: "Only active accounts can create a workspace." }, 403);
      }
      console.error("company-create atomic bootstrap failed", bootstrapError);
      return respond({ error: "Unable to complete workspace creation." }, 500);
    }

    return respond({
      success: true,
      company: bootstrap.company,
      membership: bootstrap.membership,
    }, 201);
  } catch (error) {
    console.error("company-create error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
