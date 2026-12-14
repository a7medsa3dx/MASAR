import { companyInviteOrigin } from "./invite-origin.mjs";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import {
  canInviteCompanyMember,
  resolveActiveCompanyTeamIds,
  resolveTenantActor,
} from "../_shared/tenant-auth.ts";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const stagedOrigin = allowStagingPreviewOrigin(name => Deno.env.get(name));
if (stagedOrigin) ALLOWED_ORIGINS.add(stagedOrigin);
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

function hex(bytes: Uint8Array) {
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(new Uint8Array(digest));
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
    if (Deno.env.get("TENANT_INVITATIONS_ENABLED") !== "true") {
      return respond({ code: "INVITATIONS_NOT_ENABLED", error: "Company invitations are not enabled yet." }, 403);
    }

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-invitations missing required environment variables");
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
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return respond({ error: "Invalid JSON body." }, 400); }
    const action = body.action;
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (action === "accept") {
      const token = typeof body?.token === "string" ? body.token.trim() : "";
      if (!/^[0-9a-f]{64}$/i.test(token)) return respond({ error: "A valid invitation token is required." }, 400);
      const email = authData.user.email?.trim().toLowerCase();
      if (authData.user.is_anonymous || !email || !authData.user.email_confirmed_at) {
        return respond({ code: "VERIFIED_EMAIL_REQUIRED", error: "Sign in with the verified email address that received the invitation." }, 403);
      }
      const tokenHash = await sha256(token.toLowerCase());
      const { data, error } = await admin.rpc("accept_company_invitation", {
        p_token_hash: tokenHash,
        p_user_id: authData.user.id,
        p_email: email,
      });
      if (error) {
        if (error.code === "P0002") return respond({ code: "INVITATION_UNAVAILABLE", error: "This invitation is expired, revoked, or already used." }, 410);
        if (error.code === "42501") return respond({ code: "INVITATION_NOT_ALLOWED", error: "The invitation cannot be accepted by this account." }, 403);
        if (error.code === "23505") return respond({ code: "ALREADY_A_MEMBER", error: "This account already has a membership in the company." }, 409);
        console.error("company-invitations accept failed", error);
        return respond({ error: "Unable to accept invitation." }, 500);
      }
      return respond({ success: true, membership: data }, 200);
    }

    const companyId = body?.company_id;
    if (typeof companyId !== "string" || !UUID.test(companyId)) {
      return respond({ error: "A valid company is required." }, 400);
    }
    const resolution = await resolveTenantActor(admin, authData.user.id, companyId);
    if (!resolution.ok) {
      return respond({ code: resolution.code, error: "Active company membership is required." }, 403);
    }
    const actor = resolution.actor;

    const canRevokePendingStaff = Deno.env.get("TENANT_REVOKE_PENDING_STAFF_INVITATIONS_ENABLED") === "true";
    if (action === "list_pending_staff") {
      if (Deno.env.get("TENANT_PENDING_STAFF_INVITATIONS_ENABLED") !== "true") {
        return respond({ code: "INVITATION_LIST_NOT_ENABLED", error: "Pending invitations are not enabled." }, 403);
      }
      if (authData.user.is_anonymous === true || !["owner", "admin"].includes(actor.role) ||
          actor.companyId !== companyId || body.actor_user_id !== actor.userId) {
        return respond({ code: "INVITATION_ROLE_FORBIDDEN", error: "A workspace owner or admin is required." }, 403);
      }
      const page = body.page, pageSize = 25;
      if (Object.keys(body).length !== 4 || typeof page !== "number" || !Number.isInteger(page) || page < 0 || page > 99) {
        return respond({ error: "Invalid pending invitation filters." }, 400);
      }
      const start = page * pageSize, asOf = new Date().toISOString();
      const { data, error } = await admin.from("company_invitations")
        .select("company_id,id,email,expires_at")
        .eq("company_id", actor.companyId)
        .eq("invited_role", "member")
        .is("team_id", null)
        .eq("status", "pending")
        .gt("expires_at", asOf)
        .order("expires_at").order("id")
        .range(start, start + pageSize);
      if (error || !data || data.length > pageSize + 1 ||
          data.some(row => row.company_id !== actor.companyId ||
            (canRevokePendingStaff && (typeof row.id !== "string" || !UUID.test(row.id))) ||
            typeof row.email !== "string" || row.email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) ||
            typeof row.expires_at !== "string" || !(Date.parse(row.expires_at) > Date.parse(asOf)))) {
        return respond({ error: "Unable to load pending invitations." }, 500);
      }
      return respond({
        success: true, company_id: actor.companyId, actor_user_id: actor.userId,
        invitations: data.slice(0, pageSize).map(({ id, email, expires_at }) =>
          ({ email, expires_at, ...(canRevokePendingStaff ? { id } : {}) })),
        has_next: data.length > pageSize && page < 99,
      });
    }

    if (action === "revoke_pending_staff") {
      if (!canRevokePendingStaff || Deno.env.get("TENANT_PENDING_STAFF_INVITATIONS_ENABLED") !== "true") {
        return respond({ code: "STAFF_INVITATION_REVOKE_NOT_ENABLED", error: "Staff invitation cancellation is not enabled." }, 403);
      }
      if (authData.user.is_anonymous === true || !["owner", "admin"].includes(actor.role) ||
          actor.companyId !== companyId || body.actor_user_id !== actor.userId) {
        return respond({ code: "INVITATION_ROLE_FORBIDDEN", error: "A workspace owner or admin is required." }, 403);
      }
      const invitationId = body.invitation_id;
      if (Object.keys(body).length !== 4 || typeof invitationId !== "string" || !UUID.test(invitationId)) {
        return respond({ error: "Invalid staff invitation." }, 400);
      }
      const {data,error} = await admin.rpc("revoke_pending_staff_invitation", {
        p_actor_id:actor.userId, p_company_id:companyId, p_invitation_id:invitationId,
      });
      if (error?.code === "P0002") {
        return respond({ code:"INVITATION_STATE_CHANGED", error:"The invitation is no longer pending." },409);
      }
      if (error?.code === "42501") return respond({error:"Staff invitation cancellation is unavailable."},403);
      if (error || data?.status !== "revoked" || data.company_id !== companyId ||
          data.actor_user_id !== actor.userId || data.invitation_id !== invitationId) {
        return respond({error:"Staff invitation cancellation could not be confirmed."},502);
      }
      return respond({success:true,company_id:companyId,actor_user_id:actor.userId,invitation_id:invitationId,status:"revoked"});
    }

    if (action === "create" || action === "create_staff_link") {
      const staffLink = action === "create_staff_link";
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const invitedRole = body?.role;
      const teamId = body?.team_id == null ? null : body.team_id;
      if (email.length < 5 || email.length > 320 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return respond({ error: "A valid invitation email is required." }, 400);
      }
      if (teamId !== null && (typeof teamId !== "string" || !UUID.test(teamId))) {
        return respond({ error: "A valid team is required." }, 400);
      }
      if (staffLink && (!["owner", "admin"].includes(actor.role) ||
          body.actor_user_id !== actor.userId || invitedRole !== "member" || teamId !== null)) {
        return respond({ code: "INVITATION_ROLE_FORBIDDEN", error: "A workspace owner or admin can create an employee link only." }, 403);
      }
      const actorTeamIds = actor.role === "team_leader"
        ? await resolveActiveCompanyTeamIds(admin, actor.companyId, actor.userId)
        : [];
      if (!canInviteCompanyMember(actor, invitedRole, actorTeamIds, teamId)) {
        return respond({ code: "INVITATION_ROLE_FORBIDDEN", error: "You cannot invite this role or team." }, 403);
      }
      if ((invitedRole === "team_leader" && !teamId) ||
          (teamId && !["team_leader", "member"].includes(String(invitedRole)))) {
        return respond({ error: "Team assignment does not match the invited role." }, 400);
      }
      if (teamId) {
        const { data: team, error: teamError } = await admin.from("company_teams")
          .select("id, status")
          .eq("company_id", actor.companyId)
          .eq("id", teamId)
          .maybeSingle();
        if (teamError) {
          console.error("company-invitations team lookup failed", teamError);
          return respond({ error: "Unable to verify team." }, 500);
        }
        if (!team || team.status !== "active") return respond({ error: "Active team was not found in this company." }, 404);
      }

      const appOrigin = companyInviteOrigin(url, Deno.env.get("TEAMHUB_APP_URL"), stagedOrigin);
      if (!appOrigin || (staffLink && (appOrigin !== body.app_origin || req.headers.get("Origin") !== appOrigin))) {
        return respond({ code: "INVITATION_APP_ORIGIN_UNAVAILABLE", error: "Invitation link destination is not configured for this environment." }, 503);
      }

      const { error: expireError } = await admin.from("company_invitations")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("company_id", actor.companyId)
        .eq("email", email)
        .eq("status", "pending")
        .lt("expires_at", new Date().toISOString());
      if (expireError) {
        console.error("company-invitations expired invite cleanup failed", expireError);
        return respond({ error: "Unable to prepare invitation." }, 500);
      }

      const rawTokenBytes = crypto.getRandomValues(new Uint8Array(32));
      const rawToken = hex(rawTokenBytes);
      const tokenHash = await sha256(rawToken);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data: invitation, error: insertError } = await admin.from("company_invitations")
        .insert({
          company_id: actor.companyId,
          invited_by_user_id: actor.userId,
          email,
          invited_role: invitedRole,
          team_id: teamId,
          token_hash: tokenHash,
          status: "pending",
          expires_at: expiresAt,
        })
        .select("id, company_id, email, invited_role, team_id, status, expires_at")
        .single();
      if (insertError || !invitation) {
        if (insertError?.code === "23505") return respond({ code: "PENDING_INVITATION_EXISTS", error: "A pending invitation already exists for this email." }, 409);
        console.error("company-invitations create failed", insertError);
        return respond({ error: "Unable to create invitation." }, 500);
      }

      const inviteUrl = new URL("/invite", appOrigin);
      inviteUrl.searchParams.set("token", rawToken);
      return respond({ success: true, invitation, invite_url: inviteUrl.toString(),
        ...(staffLink ? { actor_user_id: actor.userId } : {}) }, 201);
    }

    if (action === "revoke") {
      const invitationId = body?.invitation_id;
      if (typeof invitationId !== "string" || !UUID.test(invitationId)) {
        return respond({ error: "A valid invitation is required." }, 400);
      }
      const { data: invitation, error: lookupError } = await admin.from("company_invitations")
        .select("id, company_id, invited_role, team_id, invited_by_user_id, status")
        .eq("company_id", actor.companyId)
        .eq("id", invitationId)
        .maybeSingle();
      if (lookupError) {
        console.error("company-invitations revoke lookup failed", lookupError);
        return respond({ error: "Unable to verify invitation." }, 500);
      }
      if (!invitation || invitation.status !== "pending") return respond({ code: "INVITATION_UNAVAILABLE", error: "Pending invitation was not found." }, 404);
      const actorTeamIds = actor.role === "team_leader"
        ? await resolveActiveCompanyTeamIds(admin, actor.companyId, actor.userId)
        : [];
      const canRevoke = canInviteCompanyMember(actor, invitation.invited_role, actorTeamIds, invitation.team_id);
      if (!canRevoke || (actor.role === "team_leader" &&
          (invitation.invited_role !== "member" || !actorTeamIds.includes(invitation.team_id)))) {
        return respond({ code: "INVITATION_REVOKE_FORBIDDEN", error: "You cannot revoke this invitation." }, 403);
      }
      const { data: revokedInvitation, error: revokeError } = await admin.from("company_invitations")
        .update({ status: "revoked", updated_at: new Date().toISOString() })
        .eq("company_id", actor.companyId)
        .eq("id", invitationId)
        .eq("status", "pending")
        .select("id, status")
        .maybeSingle();
      if (revokeError) {
        console.error("company-invitations revoke failed", revokeError);
        return respond({ error: "Unable to revoke invitation." }, 500);
      }
      // A concurrent accept/revoke may win after the earlier lookup. Report
      // success only when this conditional state transition changed the row.
      if (!revokedInvitation || revokedInvitation.status !== "revoked") {
        return respond({ code: "INVITATION_STATE_CHANGED", error: "The invitation is no longer pending." }, 409);
      }
      return respond({ success: true, invitation_id: revokedInvitation.id });
    }

    return respond({ error: "Unsupported invitation action." }, 400);
  } catch (error) {
    console.error("company-invitations request failed", error);
    return respond({ error: "Unexpected invitation service error." }, 500);
  }
});
