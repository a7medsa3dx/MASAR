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
  INVALID_MESSAGE: { status: 400, code: "INVALID_MESSAGE", error: "Message must contain between 1 and 5000 characters." },
  CONNECTION_NOT_FOUND: { status: 404, code: "CONNECTION_NOT_FOUND", error: "Connection was not found." },
  CONNECTION_NOT_ACCEPTED: { status: 403, code: "CONNECTION_NOT_ACCEPTED", error: "Messaging requires an accepted connection." },
  NOT_CONNECTION_PARTICIPANT: { status: 403, code: "NOT_CONNECTION_PARTICIPANT", error: "You are not a participant in this conversation." },
  ACTOR_INACTIVE: { status: 403, code: "ACCOUNT_INACTIVE", error: "Your account is not active." },
  PARTICIPANT_INACTIVE: { status: 403, code: "PARTICIPANT_INACTIVE", error: "This conversation is unavailable." },
  CONNECTION_BLOCKED: { status: 403, code: "CONNECTION_BLOCKED", error: "This conversation is unavailable." },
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
    // The matching SQL draft must be approved and applied before enabling this endpoint.
    if (Deno.env.get("TENANT_CONNECTION_MESSAGING_ENABLED") !== "true") {
      return respond({ code: "CONNECTION_MESSAGING_NOT_ENABLED", error: "Connection messaging is not enabled yet." }, 403);
    }

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ") || authorization.length <= 7) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }

    if (typeof body.connection_id !== "string" || !UUID_RE.test(body.connection_id)) {
      return respond({ code: "INVALID_CONNECTION", error: "A valid connection is required." }, 400);
    }
    if (typeof body.message !== "string") {
      return respond({ code: "INVALID_MESSAGE", error: "Message must contain between 1 and 5000 characters." }, 400);
    }
    const message = body.message.trim();
    if (message.length < 1 || message.length > 5000) {
      return respond({ code: "INVALID_MESSAGE", error: "Message must contain between 1 and 5000 characters." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("connection-message missing required environment variables");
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
    // Actor identity comes only from the verified bearer token; the browser cannot choose it.
    const { data, error } = await admin.rpc("send_connection_message", {
      p_actor_id: authData.user.id,
      p_connection_id: body.connection_id,
      p_body: message,
    });

    if (error) {
      const messageText = typeof error.message === "string" ? error.message : "";
      const knownCode = Object.keys(RPC_ERRORS).find(code => messageText.includes(code));
      if (knownCode) {
        const mapped = RPC_ERRORS[knownCode];
        return respond({ code: mapped.code, error: mapped.error }, mapped.status);
      }
      console.error("connection-message RPC failed", error.code ?? "unknown");
      return respond({ error: "Unable to send message." }, 500);
    }

    if (!data || typeof data !== "object" ||
        data.success !== true ||
        typeof data.conversation_id !== "string" ||
        typeof data.message_id !== "string" ||
        data.sender_id !== authData.user.id ||
        typeof data.recipient_id !== "string") {
      console.error("connection-message RPC returned an invalid response");
      return respond({ error: "Unable to verify message result." }, 500);
    }

    return respond({
      success: true,
      conversation_id: data.conversation_id,
      message: {
        id: data.message_id,
        sender_id: data.sender_id,
        recipient_id: data.recipient_id,
        body: message,
      },
    }, 201);
  } catch (error) {
    console.error("connection-message error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
