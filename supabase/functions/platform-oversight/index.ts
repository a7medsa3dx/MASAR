import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { readLimitedRequestBody } from "../../../platform/read-limited-request-body.mjs";
import {
  getPlatformOversightNextCursor,
  parsePlatformOversightCursor,
  PLATFORM_OVERSIGHT_PAGE_SIZE,
} from "../../../platform/platform-oversight-pagination.mjs";

const PAGE_SIZE = PLATFORM_OVERSIGHT_PAGE_SIZE;
const MAX_REQUEST_BODY_BYTES = 4_096;

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const stagingOrigin=allowStagingPreviewOrigin(name=>Deno.env.get(name));
if(stagingOrigin)ALLOWED_ORIGINS.add(stagingOrigin);

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
    if (Deno.env.get("PLATFORM_OVERSIGHT_ENABLED") !== "true") {
      return respond({ code: "PLATFORM_OVERSIGHT_NOT_ENABLED", error: "Platform oversight is not enabled." }, 403);
    }

    if (origin !== null && !ALLOWED_ORIGINS.has(origin)) return respond({ code: "PLATFORM_ACCESS_DENIED" }, 403);
    const authorization = /^Bearer ([^\s,]+)$/.exec(req.headers.get("Authorization") ?? "");
    if (!authorization) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("platform-oversight missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization[1]);
    if (authError || !authData.user || authData.user.is_anonymous === true) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }

    if (authData.user.factors?.some(factor => factor.status === "verified")) {
      const assurance = await authClient.auth.getClaims(authorization[1]);
      if (assurance.error || assurance.data?.claims?.sub !== authData.user.id || assurance.data.claims.aal !== "aal2")
        return respond({code:"PLATFORM_ACCESS_DENIED"},403);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("active, account_status")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (profileError) throw new Error("Unable to verify global account status");
    if (profile?.active !== true || profile?.account_status !== "active") {
      return respond({ code: "ACCOUNT_INACTIVE", error: "Account access is suspended." }, 403);
    }

    // Platform identity is read only from the protected server-side registry.
    // JWT user metadata, app_metadata, and browser-supplied roles are ignored.
    const { data: platformAdmin, error: platformAdminError } = await admin.from("platform_admins")
      .select("user_id, status")
      .eq("user_id", authData.user.id)
      .eq("status", "active")
      .maybeSingle();
    if (platformAdminError) throw new Error("Unable to verify platform administrator identity");
    if (!platformAdmin || platformAdmin.user_id !== authData.user.id || platformAdmin.status !== "active") {
      return respond({ code: "PLATFORM_ACCESS_DENIED", error: "Platform administrator access is required." }, 403);
    }

    let requestedCursor: { created_at: string; id: string } | null = null;
    try {
      const bodyText = await readLimitedRequestBody(req, MAX_REQUEST_BODY_BYTES);
      if (bodyText === null) {
        return respond({ code: "REQUEST_TOO_LARGE", error: "Request body exceeds the supported size." }, 413);
      }
      const body = JSON.parse(bodyText);
      const parsedCursor = parsePlatformOversightCursor(body);
      if (!parsedCursor.ok) {
        return parsedCursor.code === "INVALID_PAGE"
          ? respond({ code: "INVALID_PAGE", error: "Page cursor is invalid." }, 400)
          : respond({ code: "INVALID_BODY", error: "A JSON object request body is required." }, 400);
      }
      requestedCursor = parsedCursor.cursor ?? null;
    } catch {
      return respond({ code: "INVALID_BODY", error: "A valid JSON request body is required." }, 400);
    }
    // Keyset pagination keeps page boundaries stable when companies are added between requests.
    // created_at sorts descending; id is the deterministic ascending tie-breaker.
    const pageSize = PAGE_SIZE;
    let companiesQuery = admin.from("companies")
      .select("id, name, slug, status, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true });
    if (requestedCursor) {
      companiesQuery = companiesQuery.or(
        `created_at.lt.${requestedCursor.created_at},and(created_at.eq.${requestedCursor.created_at},id.gt.${requestedCursor.id})`,
      );
    }
    const { data: companies, error: companiesError } = await companiesQuery
      .range(0, pageSize - 1);
    if (companiesError) throw new Error("Unable to load platform company registry");
    const page = Array.isArray(companies) ? companies : [];
    const oversight: Record<string, unknown>[] = [];

    for (let start = 0; start < page.length; start += 20) {
      const batch = page.slice(start, start + 20);
      const batchResults = await Promise.all(batch.map(async (company) => {
        const [members, teams] = await Promise.all([
          admin.from("company_memberships")
            .select("id", { count: "exact", head: true })
            .eq("company_id", company.id)
            .eq("status", "active"),
          admin.from("company_teams")
            .select("id", { count: "exact", head: true })
            .eq("company_id", company.id)
            .eq("status", "active"),
        ]);
        if (members.error || teams.error) throw new Error("Unable to calculate platform aggregates");
        return {
          company: {
            id: company.id,
            name: company.name,
            slug: company.slug,
            status: company.status,
            created_at: company.created_at,
          },
          aggregates: {
            active_member_count: members.count ?? 0,
            active_team_count: teams.count ?? 0,
          },
        };
      }));
      oversight.push(...batchResults);
    }

    // A queued page should not outlive a revoked actor. Recheck both
    // protected records after the read, before releasing registry rows.
    const [currentProfile,currentAdmin] = await Promise.all([
      admin.from("profiles").select("active, account_status").eq("id", authData.user.id).maybeSingle(),
      admin.from("platform_admins").select("user_id, status").eq("user_id", authData.user.id).eq("status", "active").maybeSingle(),
    ]);
    if(currentProfile.error||currentAdmin.error)throw new Error("Unable to recheck platform access");
    if(currentProfile.data?.active!==true||currentProfile.data.account_status!=="active"||
      currentAdmin.data?.user_id!==authData.user.id||currentAdmin.data.status!=="active")
      return respond({code:"PLATFORM_ACCESS_DENIED"},403);

    return respond({
      success: true,
      companies: oversight,
      next_cursor: getPlatformOversightNextCursor(page.at(-1), page.length),
    });
  } catch {
    console.error("platform-oversight request failed");
    return respond({ error: "Unexpected server error." }, 500);
  }
});
