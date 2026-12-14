import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    // Remains off until the shared-lock SQL migration is reviewed, approved and applied.
    if (Deno.env.get("TENANT_USER_BLOCKS_ENABLED") !== "true") {
      return respond({ code: "USER_BLOCKS_NOT_ENABLED", error: "User blocking is not enabled yet." }, 403);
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
    const action = body.action;
    const targetId = body.target_user_id;
    if (typeof action !== "string" || !["block", "unblock"].includes(action) ||
        typeof targetId !== "string" || !UUID_RE.test(targetId)) {
      return respond({ code: "INVALID_ARGUMENT", error: "Invalid block action or target." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("user-block missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }
    if (authData.user.id === targetId) {
      return respond({ code: "INVALID_ARGUMENT", error: "You cannot block your own account." }, 400);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc("mutate_user_block", {
      p_actor_id: authData.user.id,
      p_target_id: targetId,
      p_action: action,
    });
    if (error) {
      const message = typeof error.message === "string" ? error.message : "";
      const known = message.includes("ACTOR_INACTIVE")
        ? { status: 403, code: "ACCOUNT_INACTIVE", error: "Account access is suspended." }
        : message.includes("TARGET_UNAVAILABLE")
          ? { status: 404, code: "TARGET_NOT_FOUND", error: "Account was not found." }
          : message.includes("INVALID_ARGUMENT")
            ? { status: 400, code: "INVALID_ARGUMENT", error: "Invalid block action or target." }
            : null;
      if (known) return respond({ code: known.code, error: known.error }, known.status);
      console.error("user-block atomic mutation failed", error.code ?? "unknown");
      return respond({ error: "Unable to update block settings." }, 500);
    }
    if (!data || typeof data !== "object" || !("blocked" in data)) {
      console.error("user-block RPC returned an invalid response");
      return respond({ error: "Unable to verify block result." }, 500);
    }
    return respond({ success: true, blocked: data.blocked === true });
  } catch (error) {
    console.error("user-block error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
