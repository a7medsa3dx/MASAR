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

const RPC_ERRORS: Record<string, { status: number; code: string; error: string }> = {
  INVALID_ARGUMENT: { status: 400, code: "INVALID_ARGUMENT", error: "Invalid connection action." },
  INVALID_RECIPIENT: { status: 400, code: "INVALID_RECIPIENT", error: "A valid recipient is required." },
  INVALID_CONNECTION: { status: 400, code: "INVALID_CONNECTION", error: "A valid connection is required." },
  ACTOR_INACTIVE: { status: 403, code: "ACCOUNT_INACTIVE", error: "Account access is suspended." },
  RECIPIENT_UNAVAILABLE: { status: 404, code: "RECIPIENT_UNAVAILABLE", error: "This account is unavailable." },
  BLOCKED: { status: 403, code: "BLOCKED", error: "Connection is unavailable." },
  CONNECTION_NOT_ALLOWED: { status: 403, code: "CONNECTION_NOT_ALLOWED", error: "This person is not accepting connection requests from you." },
  CONNECTION_ACTION_DENIED: { status: 403, code: "CONNECTION_ACTION_DENIED", error: "You cannot perform this connection action." },
  CONNECTION_NOT_FOUND: { status: 404, code: "CONNECTION_NOT_FOUND", error: "Connection was not found." },
  CONNECTION_UNAVAILABLE: { status: 409, code: "CONNECTION_UNAVAILABLE", error: "This connection can no longer be accepted." },
  CONNECTION_POLICY_CHANGED: { status: 409, code: "CONNECTION_POLICY_CHANGED", error: "The recipient's connection settings no longer allow this request." },
};

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    // Keep disabled until the atomic SQL draft is reviewed, approved and applied.
    if (Deno.env.get("TENANT_CONNECTION_REQUESTS_ENABLED") !== "true") {
      return respond({ code: "CONNECTION_REQUESTS_NOT_ENABLED", error: "Connection requests are not enabled yet." }, 403);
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
    if (typeof action !== "string" || !["request", "accept", "decline", "cancel"].includes(action)) {
      return respond({ code: "INVALID_ARGUMENT", error: "Unsupported connection action." }, 400);
    }
    if (action === "request") {
      if (typeof body.recipient_id !== "string" || !UUID_RE.test(body.recipient_id)) {
        return respond({ code: "INVALID_RECIPIENT", error: "A valid recipient is required." }, 400);
      }
    } else if (typeof body.connection_id !== "string" || !UUID_RE.test(body.connection_id)) {
      return respond({ code: "INVALID_CONNECTION", error: "A valid connection is required." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("connection-request missing required environment variables");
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
    // The actor ID is sourced exclusively from the verified access token.
    const { data, error } = await admin.rpc("mutate_user_connection", {
      p_actor_id: authData.user.id,
      p_action: action,
      p_recipient_id: action === "request" ? body.recipient_id : null,
      p_connection_id: action === "request" ? null : body.connection_id,
    });

    if (error) {
      const message = typeof error.message === "string" ? error.message : "";
      const knownCode = Object.keys(RPC_ERRORS).find(code => message.includes(code));
      if (error.code === "23505") {
        return respond({ code: "CONNECTION_EXISTS", error: "A connection record already exists." }, 409);
      }
      if (knownCode) {
        const mapped = RPC_ERRORS[knownCode];
        return respond({ code: mapped.code, error: mapped.error }, mapped.status);
      }
      console.error("connection-request atomic mutation failed", error.code ?? "unknown");
      return respond({ error: "Unable to update connection." }, 500);
    }

    const connection = data && typeof data === "object" && "connection_id" in data
      ? {
          id: data.connection_id,
          requester_id: data.requester_id,
          recipient_id: data.recipient_id,
          status: data.status,
        }
      : null;
    if (!connection) {
      console.error("connection-request RPC returned an invalid response");
      return respond({ error: "Unable to verify connection result." }, 500);
    }
    return respond({ success: true, connection }, action === "request" ? 201 : 200);
  } catch (error) {
    console.error("connection-request error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
