import { createClient } from "npm:@supabase/supabase-js@2";
import { filterDiscoverableProfiles, normalizeDiscoveryQuery } from "../../../platform/discovery-policy.mjs";
import { readLimitedRequestBody } from "../../../platform/read-limited-request-body.mjs";

const MAX_REQUEST_BODY_BYTES = 4096;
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

async function fetchAllBlockEdges(admin: any, column: "blocker_id" | "blocked_id", userId: string) {
  const rows: { blocker_id: string; blocked_id: string }[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await admin.from("user_blocks")
      .select("blocker_id, blocked_id")
      .eq(column, userId)
      .range(offset, offset + 499);
    if (error) return { data: null, error };
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < 500) break;
  }
  return { data: rows, error: null };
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
    if (Deno.env.get("TENANT_GLOBAL_DISCOVERY_ENABLED") !== "true") {
      return respond({ code: "GLOBAL_DISCOVERY_NOT_ENABLED", error: "Global user discovery is not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    let rawQuery: unknown;
    try {
      const rawBody = await readLimitedRequestBody(req, MAX_REQUEST_BODY_BYTES);
      if (rawBody === null) return respond({ code: "REQUEST_BODY_TOO_LARGE", error: "Request body is too large." }, 413);
      const body = JSON.parse(rawBody);
      rawQuery = body?.query;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    let normalized;
    try {
      normalized = normalizeDiscoveryQuery(rawQuery);
    } catch {
      return respond({ error: "Invalid search query." }, 400);
    }
    if (!normalized.ok) {
      const status = normalized.reason === "query_too_short" ? 400 : 413;
      return respond({ code: normalized.reason.toUpperCase(), error: "Search must contain 3-80 characters." }, status);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("global-user-discovery missing required environment variables");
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
    const { data: viewer, error: viewerError } = await admin.from("profiles")
      .select("id, active, account_status")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (viewerError) {
      console.error("global-user-discovery viewer lookup failed");
      return respond({ error: "Unable to verify account status." }, 500);
    }
    if (viewer?.active !== true || viewer?.account_status !== "active") {
      return respond({ code: "ACCOUNT_INACTIVE", error: "Account access is suspended." }, 403);
    }

    // Escape SQL LIKE wildcards before passing user input to PostgREST filters.
    const escaped = normalized.query.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escaped}%`;
    const profileFields = "id, username, full_name, avatar_url, headline, account_status, discoverable";
    const [usernameResult, nameResult, blockedByViewer, blockedViewer] = await Promise.all([
      admin.from("profiles").select(profileFields)
        .eq("active", true).eq("account_status", "active").eq("discoverable", true)
        .neq("id", authData.user.id).ilike("username", pattern).limit(30),
      admin.from("profiles").select(profileFields)
        .eq("active", true).eq("account_status", "active").eq("discoverable", true)
        .neq("id", authData.user.id).ilike("full_name", pattern).limit(30),
      fetchAllBlockEdges(admin, "blocker_id", authData.user.id),
      fetchAllBlockEdges(admin, "blocked_id", authData.user.id),
    ]);
    if (usernameResult.error || nameResult.error || blockedByViewer.error || blockedViewer.error) {
      console.error("global-user-discovery search failed");
      return respond({ error: "Unable to search users right now." }, 500);
    }

    const candidates = new Map();
    for (const profile of [
      ...(Array.isArray(usernameResult.data) ? usernameResult.data : []),
      ...(Array.isArray(nameResult.data) ? nameResult.data : []),
    ]) {
      if (profile?.id) candidates.set(profile.id, {
        userId: profile.id,
        username: profile.username,
        displayName: profile.full_name,
        avatarUrl: profile.avatar_url,
        headline: profile.headline,
        accountStatus: profile.account_status,
        discoverable: profile.discoverable,
      });
    }
    const blockedPairs = [
      ...(Array.isArray(blockedByViewer.data) ? blockedByViewer.data : []),
      ...(Array.isArray(blockedViewer.data) ? blockedViewer.data : []),
    ].map(pair => ({ blockerId: pair.blocker_id, blockedId: pair.blocked_id }));

    const users = filterDiscoverableProfiles([...candidates.values()], {
      userId: authData.user.id,
      accountStatus: viewer.account_status,
    }, blockedPairs).slice(0, 25);

    return respond({ success: true, users });
  } catch (error) {
    console.error("global-user-discovery error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
