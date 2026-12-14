import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import {
  canManageCompanyMember,
  resolveActiveCompanyTeamIds,
  resolveTenantActor,
  type ManagedCompanyMember,
} from "../_shared/tenant-auth.ts";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
    // Keep writes disabled until the team schema and RLS are approved and applied in staging.
    if (Deno.env.get("TENANT_TEAM_MANAGEMENT_ENABLED") !== "true") {
      return respond({ code: "TEAM_MANAGEMENT_NOT_ENABLED", error: "Team management is not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-team-manage missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) {
      return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);
    }

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) {
      return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "Invalid JSON body." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const action = body.action;
    const companyId = body?.company_id;
    if (typeof companyId !== "string" || !UUID.test(companyId)) {
      return respond({ error: "A valid company is required." }, 400);
    }
    if (action !== "create_team" && action !== "assign_member" && action !== "remove_member") {
      return respond({ error: "Unsupported team action." }, 400);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const resolution = await resolveTenantActor(admin, authData.user.id, companyId);
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({ code: resolution.code, error: "Active company membership is required." }, status);
    }
    const actor = resolution.actor;

    if (action === "create_team") {
      if (!["owner", "admin", "manager"].includes(actor.role)) {
        return respond({ error: "Only company management can create teams." }, 403);
      }
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const description = typeof body?.description === "string" ? body.description.trim() : null;
      if (!name || name.length > 100 || (description !== null && description.length > 500)) {
        return respond({ error: "Team name or description is invalid." }, 400);
      }
      const { data: team, error } = await admin.from("company_teams")
        .insert({ company_id: actor.companyId, name, description: description || null })
        .select("id, company_id, name, description, status")
        .single();
      if (error || !team) {
        if (error?.code === "23505") return respond({ code: "TEAM_NAME_TAKEN", error: "A team with this name already exists." }, 409);
        console.error("company-team-manage create team failed", error);
        return respond({ error: "Unable to create team." }, 500);
      }
      return respond({ success: true, team }, 201);
    }

    const teamId = body?.team_id;
    const targetUserId = body?.user_id;
    if (typeof teamId !== "string" || !UUID.test(teamId) ||
        typeof targetUserId !== "string" || !UUID.test(targetUserId)) {
      return respond({ error: "A valid team and member are required." }, 400);
    }

    const { data: team, error: teamError } = await admin.from("company_teams")
      .select("id, company_id, status")
      .eq("id", teamId)
      .eq("company_id", actor.companyId)
      .maybeSingle();
    if (teamError) {
      console.error("company-team-manage team lookup failed", teamError);
      return respond({ error: "Unable to verify team." }, 500);
    }
    if (!team || team.status !== "active") return respond({ error: "Active team was not found in this company." }, 404);

    const { data: target, error: targetError } = await admin.from("company_memberships")
      .select("company_id, user_id, role, status")
      .eq("company_id", actor.companyId)
      .eq("user_id", targetUserId)
      .maybeSingle();
    if (targetError) {
      console.error("company-team-manage member lookup failed", targetError);
      return respond({ error: "Unable to verify company membership." }, 500);
    }
    if (!target || target.status !== "active") {
      return respond({ error: "An active company member is required." }, 404);
    }

    // Global account suspension must override any still-active company membership.
    const { data: targetProfile, error: targetProfileError } = await admin.from("profiles")
      .select("account_status")
      .eq("id", targetUserId)
      .maybeSingle();
    if (targetProfileError) {
      console.error("company-team-manage target account lookup failed", targetProfileError);
      return respond({ error: "Unable to verify member account status." }, 500);
    }
    if (!targetProfile || targetProfile.account_status !== "active") {
      return respond({ code: "TARGET_ACCOUNT_INACTIVE", error: "This account is not active on TEAMHUB PRO." }, 409);
    }

    const actorTeamIds = await resolveActiveCompanyTeamIds(admin, actor.companyId, actor.userId);
    const targetTeamIds = await resolveActiveCompanyTeamIds(admin, actor.companyId, targetUserId);
    const companyManagerAllowed = canManageCompanyMember(actor, target as ManagedCompanyMember);
    const teamLeaderAllowed = actor.role === "team_leader" &&
      target.role === "member" &&
      actorTeamIds.includes(teamId) &&
      (action === "assign_member" || (action === "remove_member" && targetTeamIds.includes(teamId)));
    if (!companyManagerAllowed && !teamLeaderAllowed) {
      return respond({ error: "You cannot manage this member outside your team permissions." }, 403);
    }

    if (action === "assign_member") {
      const requestedRole = body?.team_role;
      const allowedRole = requestedRole === "team_leader" ? "team_leader" : requestedRole === "member" ? "member" : null;
      if (!allowedRole || (allowedRole === "team_leader" && !["owner", "admin", "manager"].includes(actor.role))) {
        return respond({ error: "Invalid team role or insufficient permission." }, 403);
      }
      if ((target.role === "team_leader") !== (allowedRole === "team_leader") ||
          (target.role !== "team_leader" && target.role !== "member")) {
        return respond({ error: "Team role must match the member's company role." }, 409);
      }
      const { data: existing, error: existingError } = await admin.from("company_team_memberships")
        .select("id, status")
        .eq("company_id", actor.companyId)
        .eq("team_id", teamId)
        .eq("user_id", targetUserId)
        .maybeSingle();
      if (existingError) {
        console.error("company-team-manage assignment lookup failed", existingError);
        return respond({ error: "Unable to verify existing team assignment." }, 500);
      }
      if (existing?.status === "active") return respond({ code: "ALREADY_ASSIGNED", error: "This member is already assigned to the team." }, 409);

      const payload = {
        company_id: actor.companyId,
        team_id: teamId,
        user_id: targetUserId,
        company_role: target.role,
        team_role: allowedRole,
        status: "active",
        joined_at: new Date().toISOString(),
      };
      // Reactivation is conditional on the exact state read above. If a
      // concurrent request changes the assignment first, do not overwrite it.
      const query = existing
        ? admin.from("company_team_memberships").update(payload)
            .eq("id", existing.id).eq("status", existing.status)
        : admin.from("company_team_memberships").insert(payload);
      const { data: assignment, error: saveError } = await query
        .select("id, company_id, team_id, user_id, company_role, team_role, status")
        .maybeSingle();
      if (saveError) {
        if (saveError.code === "23505") return respond({ code: "TEAM_ASSIGNMENT_CONFLICT", error: "The assignment conflicts with an existing team role or leader." }, 409);
        console.error("company-team-manage assignment save failed", saveError);
        return respond({ error: "Unable to save team assignment." }, 500);
      }
      if (!assignment) {
        return respond({ code: "ASSIGNMENT_CHANGED", error: "The team assignment changed. Reload and try again." }, 409);
      }
      return respond({ success: true, assignment }, 201);
    }

    if (actor.role === "team_leader" && target.role !== "member") {
      return respond({ error: "Team leaders can remove ordinary members only." }, 403);
    }
    // A staff-only removal must not apply to an employee promoted since the roster was read.
    const staffOnly = body.team_role !== undefined;
    if (staffOnly && (body.team_role !== "member" || target.role !== "member")) {
      return respond({ code: "ASSIGNMENT_CHANGED", error: "The active staff assignment changed." }, 409);
    }
    let removal = admin.from("company_team_memberships")
      .update({ status: "left" })
      .eq("company_id", actor.companyId)
      .eq("team_id", teamId)
      .eq("user_id", targetUserId)
      .eq("status", "active");
    if (staffOnly) removal = removal.eq("team_role", "member").eq("company_role", "member");
    const { data: removed, error: removeError } = await removal
      .select("id, company_id, team_id, user_id, team_role, status")
      .maybeSingle();
    if (removeError) {
      console.error("company-team-manage removal failed", removeError);
      return respond({ error: "Unable to remove team member." }, 500);
    }
    if (!removed) return respond({ code: "ASSIGNMENT_CHANGED", error: "The active team assignment was not found." }, 409);
    return respond({ success: true, assignment: removed });
  } catch (error) {
    console.error("company-team-manage error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
