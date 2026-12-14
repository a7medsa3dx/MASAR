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
  INVALID_READ_ARGUMENT: { status: 400, code: "INVALID_READ_ARGUMENT", error: "Invalid message page request." },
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
    // The matching SQL draft must be approved and applied before enabling reads.
    if (Deno.env.get("TENANT_CONNECTION_MESSAGING_ENABLED") !== "true") {
      return respond({ code: "CONNECTION_MESSAGING_NOT_ENABLED", error: "Connection messaging is not enabled yet." }, 403);
    }

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ") || authorization.length <= 7) {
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

    if (typeof body.connection_id !== "string" || !UUID_RE.test(body.connection_id)) {
      return respond({ code: "INVALID_CONNECTION", error: "A valid connection is required." }, 400);
    }

    const beforeCreatedAt = body.before_created_at ?? null;
    const beforeMessageId = body.before_message_id ?? null;
    if ((beforeCreatedAt === null) !== (beforeMessageId === null)) {
      return respond({ code: "INVALID_CURSOR", error: "Both cursor fields must be supplied together." }, 400);
    }
    if (beforeCreatedAt !== null &&
        (typeof beforeCreatedAt !== "string" ||
         !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(beforeCreatedAt) ||
         !Number.isFinite(Date.parse(beforeCreatedAt)))) {
      return respond({ code: "INVALID_CURSOR", error: "A valid message timestamp is required." }, 400);
    }
    if (beforeMessageId !== null &&
        (typeof beforeMessageId !== "string" || !UUID_RE.test(beforeMessageId))) {
      return respond({ code: "INVALID_CURSOR", error: "A valid message cursor is required." }, 400);
    }

    const limit = body.limit === undefined ? 30 : body.limit;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      return respond({ code: "INVALID_LIMIT", error: "Page size must be between 1 and 50." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("connection-conversation missing required environment variables");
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
    // Actor identity comes only from the verified bearer token.
    const { data, error } = await admin.rpc("read_connection_messages", {
      p_actor_id: authData.user.id,
      p_connection_id: body.connection_id,
      p_before_created_at: beforeCreatedAt,
      p_before_message_id: beforeMessageId,
      p_limit: limit,
    });

    if (error) {
      const messageText = typeof error.message === "string" ? error.message : "";
      const knownCode = Object.keys(RPC_ERRORS).find(code => messageText.includes(code));
      if (knownCode) {
        const mapped = RPC_ERRORS[knownCode];
        return respond({ code: mapped.code, error: mapped.error }, mapped.status);
      }
      console.error("connection-conversation RPC failed", error.code ?? "unknown");
      return respond({ error: "Unable to load conversation." }, 500);
    }

    if (!data || typeof data !== "object" ||
        data.success !== true ||
        !(data.conversation_id === null || typeof data.conversation_id === "string") ||
        !Array.isArray(data.messages) ||
        typeof data.has_more !== "boolean" ||
        !(data.next_cursor === null || typeof data.next_cursor === "object")) {
      console.error("connection-conversation RPC returned an invalid response");
      return respond({ error: "Unable to verify conversation result." }, 500);
    }

    return respond({
      success: true,
      conversation_id: data.conversation_id,
      messages: data.messages,
      has_more: data.has_more,
      next_cursor: data.next_cursor,
    });
  } catch (error) {
    console.error("connection-conversation error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
