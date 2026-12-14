/**
 * Server-only tenant identity resolver for future Edge Function integration.
 *
 * This module must receive a trusted Supabase admin client and a user ID obtained
 * from auth.getUser(bearerToken). Never pass client-supplied role/status values.
 * It intentionally fails closed until the additive membership migration exists.
 */
export type TenantRole = "owner" | "admin" | "manager" | "team_leader" | "member";

export type TenantActor = {
  userId: string;
  accountStatus: "active";
  companyId: string;
  role: TenantRole;
  membershipStatus: "active";
  employeeCode: string | null;
};

export type TenantResolution =
  | { ok: true; actor: TenantActor }
  | {
      ok: false;
      code:
        | "AUTH_REQUIRED"
        | "ACCOUNT_INACTIVE"
        | "NO_ACTIVE_MEMBERSHIP"
        | "COMPANY_SELECTION_REQUIRED"
        | "COMPANY_ACCESS_DENIED";
    };

type QueryResult<T> = { data: T | null; error: { message?: string } | null };
type AdminClient = {
  from(table: string): any;
};

export async function resolveTenantActor(
  admin: AdminClient,
  authenticatedUserId: string | null | undefined,
  requestedCompanyId?: string | null,
): Promise<TenantResolution> {
  if (!authenticatedUserId) return { ok: false, code: "AUTH_REQUIRED" };

  const profileResult = await admin.from("profiles")
    .select("active, account_status")
    .eq("id", authenticatedUserId)
    .maybeSingle();

  if (profileResult.error) throw new Error("Unable to verify global account status");
  if (profileResult.data?.active !== true || profileResult.data?.account_status !== "active") {
    return { ok: false, code: "ACCOUNT_INACTIVE" };
  }

  let membershipsQuery = admin.from("company_memberships")
    .select("company_id, role, status, employee_code")
    .eq("user_id", authenticatedUserId)
    .eq("status", "active");

  if (requestedCompanyId) {
    membershipsQuery = membershipsQuery.eq("company_id", requestedCompanyId);
  }

  const membershipResult = await membershipsQuery as QueryResult<Record<string, unknown>[]>;
  if (membershipResult.error) throw new Error("Unable to resolve company membership");

  const memberships = Array.isArray(membershipResult.data) ? membershipResult.data : [];
  if (requestedCompanyId) {
    if (memberships.length !== 1) return { ok: false, code: "COMPANY_ACCESS_DENIED" };
  } else if (memberships.length === 0) {
    return { ok: false, code: "NO_ACTIVE_MEMBERSHIP" };
  } else if (memberships.length > 1) {
    return { ok: false, code: "COMPANY_SELECTION_REQUIRED" };
  }

  const membership = memberships[0];
  const role = membership.role;
  if (
    typeof membership.company_id !== "string" ||
    !["owner", "admin", "manager", "team_leader", "member"].includes(String(role)) ||
    membership.status !== "active"
  ) {
    return { ok: false, code: "COMPANY_ACCESS_DENIED" };
  }

  const companyResult = await admin.from("companies")
    .select("status")
    .eq("id", membership.company_id)
    .maybeSingle();
  if (companyResult.error) throw new Error("Unable to verify company status");
  if (companyResult.data?.status !== "active") {
    return { ok: false, code: "COMPANY_ACCESS_DENIED" };
  }

  return {
    ok: true,
    actor: {
      userId: authenticatedUserId,
      accountStatus: "active",
      companyId: membership.company_id,
      role: role as TenantRole,
      membershipStatus: "active",
      employeeCode: typeof membership.employee_code === "string"
        ? membership.employee_code
        : null,
    },
  };
}

export function requireTenantRole(
  actor: TenantActor,
  allowedRoles: readonly TenantRole[],
): boolean {
  return actor.accountStatus === "active" &&
    actor.membershipStatus === "active" &&
    allowedRoles.includes(actor.role);
}

export function isSameCompanyMembership(
  actor: TenantActor,
  target: { company_id?: unknown; status?: unknown } | null | undefined,
): boolean {
  return Boolean(
    actor.accountStatus === "active" &&
    actor.membershipStatus === "active" &&
    target &&
    target.company_id === actor.companyId &&
    target.status === "active"
  );
}

export function canResetCompanyMemberPassword(
  actor: TenantActor,
  target: { company_id?: unknown; role?: unknown; status?: unknown } | null | undefined,
): boolean {
  return requireTenantRole(actor, ["owner", "admin"]) &&
    isSameCompanyMembership(actor, target) &&
    target?.role === "member";
}

/**
 * Shared password policy for every account creation and reset path.
 * Keep validation server-side; client-side checks are only UX.
 */
export function isStrongPassword(value: unknown): value is string {
  return typeof value === "string" &&
    value.length >= 8 &&
    /[A-Z]/.test(value) &&
    /[0-9]/.test(value);
}


export type ManagedCompanyMember = {
  user_id?: unknown;
  company_id?: unknown;
  role?: unknown;
  status?: unknown;
};

/**
 * Least-privilege company/team management contract.
 * Owner/admin/manager can manage non-privileged members company-wide.
 * A team leader can manage only ordinary members sharing an explicitly
 * resolved active team assignment. Team IDs must come from trusted DB reads,
 * never from request-body claims.
 */
export function canManageCompanyMember(
  actor: TenantActor,
  target: ManagedCompanyMember | null | undefined,
): boolean {
  if (
    !target ||
    target.user_id === actor.userId ||
    target.company_id !== actor.companyId ||
    target.status !== "active"
  ) return false;

  if (["owner", "admin"].includes(actor.role)) {
    return ["manager", "team_leader", "member"].includes(String(target.role));
  }
  if (actor.role === "manager") {
    return ["team_leader", "member"].includes(String(target.role));
  }
  return false;
}

export function canManageTeamMember(
  actor: TenantActor,
  target: ManagedCompanyMember | null | undefined,
  actorTeamIds: readonly string[],
  targetTeamIds: readonly string[],
): boolean {
  if (canManageCompanyMember(actor, target)) return true;
  if (
    actor.role !== "team_leader" ||
    !target ||
    target.user_id === actor.userId ||
    target.company_id !== actor.companyId ||
    target.status !== "active" ||
    target.role !== "member"
  ) return false;

  const targetTeams = new Set(targetTeamIds);
  return actorTeamIds.some((teamId) => targetTeams.has(teamId));
}


/**
 * Load team assignments only from the trusted database client.
 * Callers must pass the already-resolved company and authenticated user IDs;
 * never substitute team IDs supplied by the browser.
 */
export async function resolveActiveCompanyTeamIds(
  admin: AdminClient,
  companyId: string,
  userId: string,
): Promise<string[]> {
  if (!companyId || !userId) throw new Error("Company and user IDs are required");
  const result = await admin.from("company_team_memberships")
    .select("team_id")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .eq("status", "active") as QueryResult<Record<string, unknown>[]>;
  if (result.error) throw new Error("Unable to resolve active company team assignments");
  return [...new Set((Array.isArray(result.data) ? result.data : [])
    .map((row) => row.team_id)
    .filter((teamId): teamId is string => typeof teamId === "string" && teamId.length > 0))];
}


/**
 * Invitation role policy. A platform-level super admin is intentionally not a
 * tenant role and can never be assigned through a company invitation.
 * Team leaders must nominate a target team from their trusted active team IDs.
 */
export function canInviteCompanyMember(
  actor: TenantActor,
  invitedRole: unknown,
  actorTeamIds: readonly string[] = [],
  invitedTeamId?: string | null,
): boolean {
  if (
    actor.accountStatus !== "active" ||
    actor.membershipStatus !== "active" ||
    !["owner", "admin", "manager", "team_leader"].includes(actor.role)
  ) return false;

  if (actor.role === "owner") {
    return ["admin", "manager", "team_leader", "member"].includes(String(invitedRole));
  }
  if (actor.role === "admin") {
    return ["manager", "team_leader", "member"].includes(String(invitedRole));
  }
  if (actor.role === "manager") {
    return ["team_leader", "member"].includes(String(invitedRole));
  }
  return invitedRole === "member" &&
    typeof invitedTeamId === "string" &&
    invitedTeamId.length > 0 &&
    actorTeamIds.includes(invitedTeamId);
}
