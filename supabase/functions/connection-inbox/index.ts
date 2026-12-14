import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const VIEWS = new Set(["incoming", "accepted"]);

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
    if (Deno.env.get("TENANT_CONNECTION_INBOX_ENABLED") !== "true") {
      return respond({ code: "CONNECTION_INBOX_NOT_ENABLED", error: "Connection inbox is not enabled yet." }, 403);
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

    const view = body.view;
    if (typeof view !== "string" || !VIEWS.has(view)) {
      return respond({ code: "INVALID_VIEW", error: "Choose incoming or accepted connections." }, 400);
    }
    const limit = body.limit === undefined ? 30 : body.limit;
    if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 50) {
      return respond({ code: "INVALID_LIMIT", error: "Limit must be between 1 and 50." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("connection-inbox missing required environment variables");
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
    const { data, error } = await admin.rpc("list_user_connections", {
      p_actor_id: authData.user.id,
      p_view: view,
      p_limit: limit,
    });
    if (error) {
      const message = typeof error.message === "string" ? error.message : "";
      if (message.includes("ACTOR_INACTIVE")) {
        return respond({ code: "ACCOUNT_INACTIVE", error: "Account access is suspended." }, 403);
      }
      if (message.includes("INVALID_CONNECTION_LIST_ARGUMENT")) {
        return respond({ code: "INVALID_ARGUMENT", error: "Invalid connection list request." }, 400);
      }
      console.error("connection-inbox list RPC failed", error.code ?? "unknown");
      return respond({ error: "Unable to load connections." }, 500);
    }

    if (!data || data.success !== true || data.view !== view || !Array.isArray(data.items)) {
      console.error("connection-inbox RPC returned an invalid response");
      return respond({ error: "Unable to verify connection list." }, 500);
    }
    return respond(data);
  } catch (error) {
    console.error("connection-inbox error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
