import {
  canInviteCompanyMember,
  canManageCompanyMember,
  canManageTeamMember,
  canResetCompanyMemberPassword,
  isSameCompanyMembership,
  requireTenantRole,
  resolveActiveCompanyTeamIds,
  resolveTenantActor,
} from "../supabase/functions/_shared/tenant-auth.ts";

function mockAdmin(
  profile: Record<string, unknown> | null,
  memberships: Record<string, unknown>[],
  companyStatus = "active",
  failures: Partial<Record<"profiles" | "company_memberships" | "companies" | "company_team_memberships", string>> = {},
  teamAssignments: Record<string, unknown>[] = [],
) {
  return {
    from(table: string) {
      const filters: Record<string, string> = {};
      const query: any = {
        select() { return query; },
        eq(column: string, value: string) { filters[column] = value; return query; },
        maybeSingle() {
          const error = failures[table as keyof typeof failures];
          const data = table === "profiles" ? profile : table === "companies" ? { status: companyStatus } : null;
          return Promise.resolve({ data: error ? null : data, error: error ? { message: error } : null });
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          const error = failures[table as keyof typeof failures];
          const rows = table === "company_team_memberships" ? teamAssignments : memberships;
          const data = table === "profiles"
            ? profile
            : rows.filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value));
          return Promise.resolve({ data: error ? null : data, error: error ? { message: error } : null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

Deno.test("tenant actor resolution requires authenticated identity and active global account", async () => {
  const noAuth = await resolveTenantActor(mockAdmin({ active: true, account_status: "active" }, []), null);
  if (noAuth.ok || noAuth.code !== "AUTH_REQUIRED") throw new Error("Expected AUTH_REQUIRED");

  const suspended = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "suspended" }, [{ user_id: "u1", company_id: "c1", role: "owner", status: "active" }]),
    "u1",
  );
  if (suspended.ok || suspended.code !== "ACCOUNT_INACTIVE") throw new Error("Expected ACCOUNT_INACTIVE");

  const legacySuspended = await resolveTenantActor(
    mockAdmin({ active: false, account_status: "active" }, [
      { user_id: "u1", company_id: "c1", role: "owner", status: "active" },
    ]),
    "u1",
  );
  if (legacySuspended.ok || legacySuspended.code !== "ACCOUNT_INACTIVE") {
    throw new Error("Legacy inactive profile flag must override active membership");
  }
});

Deno.test("tenant actor resolution rejects no membership and requires explicit selection for multiple companies", async () => {
  const noMembership = await resolveTenantActor(mockAdmin({ active: true, account_status: "active" }, []), "u1");
  if (noMembership.ok || noMembership.code !== "NO_ACTIVE_MEMBERSHIP") throw new Error("Expected NO_ACTIVE_MEMBERSHIP");

  const multi = await resolveTenantActor(mockAdmin({ active: true, account_status: "active" }, [
    { user_id: "u1", company_id: "c1", role: "owner", status: "active", employee_code: "A1" },
    { user_id: "u1", company_id: "c2", role: "member", status: "active", employee_code: "B1" },
  ]), "u1");
  if (multi.ok || multi.code !== "COMPANY_SELECTION_REQUIRED") throw new Error("Expected COMPANY_SELECTION_REQUIRED");
});

Deno.test("requested company must match one active membership and returns database-loaded role", async () => {
  const admin = mockAdmin({ active: true, account_status: "active" }, [
    { user_id: "u1", company_id: "c1", role: "owner", status: "active", employee_code: "A1" },
    { user_id: "u1", company_id: "c2", role: "member", status: "active", employee_code: "B1" },
  ]);
  const selected = await resolveTenantActor(admin, "u1", "c2");
  if (!selected.ok || selected.actor.companyId !== "c2" || selected.actor.role !== "member") {
    throw new Error("Expected company c2 membership resolved from database");
  }

  const denied = await resolveTenantActor(admin, "u1", "c3");
  if (denied.ok || denied.code !== "COMPANY_ACCESS_DENIED") throw new Error("Expected COMPANY_ACCESS_DENIED");
});


Deno.test("tenant actor resolution rejects suspended or archived companies", async () => {
  const result = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "active" }, [
      { user_id: "u1", company_id: "c1", role: "owner", status: "active" },
    ], "suspended"),
    "u1",
    "c1",
  );
  if (result.ok || result.code !== "COMPANY_ACCESS_DENIED") {
    throw new Error("Expected suspended company to deny access");
  }
});

Deno.test("privileged company actions require same-company active membership and scoped role", async () => {
  const admin = mockAdmin({ active: true, account_status: "active" }, [
    { user_id: "u1", company_id: "c1", role: "owner", status: "active", employee_code: null },
  ]);
  const result = await resolveTenantActor(admin, "u1", "c1");
  if (!result.ok) throw new Error("Expected active owner");
  const actor = result.actor;

  if (!requireTenantRole(actor, ["owner", "admin"])) throw new Error("Owner role should pass");
  if (requireTenantRole(actor, ["member"])) throw new Error("Owner must not be treated as member");
  if (!isSameCompanyMembership(actor, { company_id: "c1", status: "active" })) {
    throw new Error("Same-company active target should pass");
  }
  if (isSameCompanyMembership(actor, { company_id: "c2", status: "active" })) {
    throw new Error("Cross-company target must fail");
  }
  if (!canResetCompanyMemberPassword(actor, { company_id: "c1", role: "member", status: "active" })) {
    throw new Error("Owner should reset same-company active member password");
  }
  if (canResetCompanyMemberPassword(actor, { company_id: "c2", role: "member", status: "active" })) {
    throw new Error("Cross-company password reset must fail");
  }
  if (canResetCompanyMemberPassword(actor, { company_id: "c1", role: "owner", status: "active" })) {
    throw new Error("Owner must not reset another owner through employee reset endpoint");
  }
});


Deno.test("tenant actor resolution fails closed for malformed or unsupported membership records", async () => {
  const invalidRole = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "active" }, [
      { user_id: "u1", company_id: "c1", role: "super_admin", status: "active" },
    ]),
    "u1",
  );
  if (invalidRole.ok || invalidRole.code !== "COMPANY_ACCESS_DENIED") {
    throw new Error("Unsupported membership roles must be denied");
  }

  const missingCompanyId = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "active" }, [
      { user_id: "u1", company_id: null, role: "owner", status: "active" },
    ]),
    "u1",
  );
  if (missingCompanyId.ok || missingCompanyId.code !== "COMPANY_ACCESS_DENIED") {
    throw new Error("Memberships without a company ID must be denied");
  }

  const inactiveCompany = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "active" }, [
      { user_id: "u1", company_id: "c1", role: "owner", status: "active" },
    ], "archived"),
    "u1",
  );
  if (inactiveCompany.ok || inactiveCompany.code !== "COMPANY_ACCESS_DENIED") {
    throw new Error("Archived companies must be denied");
  }
});

Deno.test("tenant actor resolution treats database lookup failures as errors, never as authorization", async () => {
  const profileFailure = await resolveTenantActor(
    mockAdmin(null, [], "active", { profiles: "profile lookup failed" }),
    "u1",
  ).then(() => false, () => true);
  if (!profileFailure) throw new Error("Profile lookup failure must not authorize an actor");

  const membershipFailure = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "active" }, [], "active", {
      company_memberships: "membership lookup failed",
    }),
    "u1",
  ).then(() => false, () => true);
  if (!membershipFailure) throw new Error("Membership lookup failure must not authorize an actor");

  const companyFailure = await resolveTenantActor(
    mockAdmin({ active: true, account_status: "active" }, [
      { user_id: "u1", company_id: "c1", role: "owner", status: "active" },
    ], "active", { companies: "company lookup failed" }),
    "u1",
  ).then(() => false, () => true);
  if (!companyFailure) throw new Error("Company lookup failure must not authorize an actor");
});


Deno.test("team leader is a recognized company role but receives no owner/admin privileges by implication", async () => {
  const admin = mockAdmin({ active: true, account_status: "active" }, [
    { user_id: "u-team", company_id: "c1", role: "team_leader", status: "active", employee_code: "TL1" },
  ]);
  const result = await resolveTenantActor(admin, "u-team", "c1");
  if (!result.ok || result.actor.role !== "team_leader") {
    throw new Error("Active team_leader membership should resolve");
  }
  if (!requireTenantRole(result.actor, ["team_leader"])) {
    throw new Error("Explicit team_leader checks should pass");
  }
  if (requireTenantRole(result.actor, ["owner", "admin", "manager"])) {
    throw new Error("Team leader must not inherit company-wide management privileges");
  }
  if (canResetCompanyMemberPassword(result.actor, {
    company_id: "c1", role: "member", status: "active",
  })) {
    throw new Error("Team leader must not inherit employee password-reset privileges");
  }
});


Deno.test("company managers can manage only lower-privilege members in their own company", () => {
  const base = {
    userId: "manager-1",
    accountStatus: "active" as const,
    companyId: "company-1",
    role: "manager" as const,
    membershipStatus: "active" as const,
    employeeCode: null,
  };
  const member = { user_id: "member-1", company_id: "company-1", role: "member", status: "active" };
  if (!canManageCompanyMember(base, member)) throw new Error("Manager should manage same-company member");
  if (canManageCompanyMember(base, { ...member, company_id: "company-2" })) {
    throw new Error("Manager must not manage another company's member");
  }
  if (canManageCompanyMember(base, { ...member, role: "admin" })) {
    throw new Error("Manager must not manage company admins");
  }
  if (canManageCompanyMember(base, { ...member, user_id: "manager-1" })) {
    throw new Error("Manager must not manage their own membership");
  }
});

Deno.test("team leaders can manage only active ordinary members sharing a trusted team", () => {
  const leader = {
    userId: "leader-1",
    accountStatus: "active" as const,
    companyId: "company-1",
    role: "team_leader" as const,
    membershipStatus: "active" as const,
    employeeCode: "TL1",
  };
  const member = { user_id: "member-1", company_id: "company-1", role: "member", status: "active" };
  if (!canManageTeamMember(leader, member, ["team-a"], ["team-a", "team-b"])) {
    throw new Error("Leader should manage an active member in their team");
  }
  if (canManageTeamMember(leader, member, ["team-a"], ["team-b"])) {
    throw new Error("Leader must not manage a member outside their team");
  }
  if (canManageTeamMember(leader, { ...member, role: "team_leader" }, ["team-a"], ["team-a"])) {
    throw new Error("Leader must not manage another team leader");
  }
  if (canManageTeamMember(leader, { ...member, company_id: "company-2" }, ["team-a"], ["team-a"])) {
    throw new Error("Leader must not manage a cross-company member");
  }
  if (canManageTeamMember(leader, { ...member, status: "suspended" }, ["team-a"], ["team-a"])) {
    throw new Error("Leader must not manage suspended membership through active-team guard");
  }
  if (canManageTeamMember(leader, { ...member, user_id: "leader-1" }, ["team-a"], ["team-a"])) {
    throw new Error("Leader must not manage their own membership");
  }
});


Deno.test("team assignment resolver trusts only active rows for the selected company and user", async () => {
  const admin = mockAdmin({ active: true, account_status: "active" }, [], "active", {}, [
    { company_id: "c1", user_id: "u1", team_id: "team-a", status: "active" },
    { company_id: "c1", user_id: "u1", team_id: "team-a", status: "active" },
    { company_id: "c1", user_id: "u1", team_id: "team-old", status: "left" },
    { company_id: "c2", user_id: "u1", team_id: "team-other-company", status: "active" },
    { company_id: "c1", user_id: "u2", team_id: "team-other-user", status: "active" },
    { company_id: "c1", user_id: "u1", team_id: null, status: "active" },
  ]);
  const ids = await resolveActiveCompanyTeamIds(admin, "c1", "u1");
  if (ids.length !== 1 || ids[0] !== "team-a") {
    throw new Error("Only unique active team IDs for the exact company and user should be returned");
  }
});

Deno.test("team assignment lookup errors fail closed", async () => {
  const admin = mockAdmin({ active: true, account_status: "active" }, [], "active", {
    company_team_memberships: "team assignment lookup failed",
  });
  const failed = await resolveActiveCompanyTeamIds(admin, "c1", "u1")
    .then(() => false, () => true);
  if (!failed) throw new Error("Team assignment lookup failure must not produce an authorization result");
});


Deno.test("company team-management authorization matrix enforces strict role hierarchy", () => {
  const actor = (role: "owner" | "admin" | "manager" | "team_leader") => ({
    userId: role + "-1",
    accountStatus: "active" as const,
    companyId: "company-1",
    role,
    membershipStatus: "active" as const,
    employeeCode: null,
  });
  const target = (role: string, userId = "target-1", companyId = "company-1", status = "active") => ({
    user_id: userId, company_id: companyId, role, status,
  });

  for (const role of ["owner", "admin"] as const) {
    const privileged = actor(role);
    for (const targetRole of ["manager", "team_leader", "member"]) {
      if (!canManageCompanyMember(privileged, target(targetRole))) {
        throw new Error(role + " should manage " + targetRole + " in the same company");
      }
    }
    for (const targetRole of ["owner", "admin"]) {
      if (canManageCompanyMember(privileged, target(targetRole))) {
        throw new Error(role + " must not manage peer or higher company roles");
      }
    }
  }

  const manager = actor("manager");
  for (const targetRole of ["team_leader", "member"]) {
    if (!canManageCompanyMember(manager, target(targetRole))) {
      throw new Error("Manager should manage " + targetRole + " in the same company");
    }
  }
  for (const targetRole of ["owner", "admin", "manager"]) {
    if (canManageCompanyMember(manager, target(targetRole))) {
      throw new Error("Manager must not manage " + targetRole);
    }
  }

  for (const role of ["owner", "admin", "manager", "team_leader"] as const) {
    const current = actor(role);
    if (canManageCompanyMember(current, target("member", current.userId))) {
      throw new Error(role + " must not manage their own membership");
    }
    if (canManageCompanyMember(current, target("member", "other", "company-2"))) {
      throw new Error(role + " must not manage another company's member");
    }
    if (canManageCompanyMember(current, target("member", "other", "company-1", "suspended"))) {
      throw new Error(role + " must not manage a suspended membership");
    }
  }
});


Deno.test("company invitation role matrix prevents privilege escalation and cross-team invitations", () => {
  const actor = (role: "owner" | "admin" | "manager" | "team_leader") => ({
    userId: role + "-1",
    accountStatus: "active" as const,
    companyId: "company-1",
    role,
    membershipStatus: "active" as const,
    employeeCode: null,
  });

  const owner = actor("owner");
  for (const role of ["admin", "manager", "team_leader", "member"]) {
    if (!canInviteCompanyMember(owner, role)) throw new Error("Owner should be able to invite " + role);
  }
  if (canInviteCompanyMember(owner, "owner")) throw new Error("Owner role must never be granted by invitation");
  if (canInviteCompanyMember(owner, "super_admin")) throw new Error("Platform super admin must never be a tenant invitation role");

  const admin = actor("admin");
  for (const role of ["manager", "team_leader", "member"]) {
    if (!canInviteCompanyMember(admin, role)) throw new Error("Admin should be able to invite " + role);
  }
  for (const role of ["owner", "admin", "super_admin"]) {
    if (canInviteCompanyMember(admin, role)) throw new Error("Admin must not invite privileged role " + role);
  }

  const manager = actor("manager");
  for (const role of ["team_leader", "member"]) {
    if (!canInviteCompanyMember(manager, role)) throw new Error("Manager should be able to invite " + role);
  }
  for (const role of ["owner", "admin", "manager", "super_admin"]) {
    if (canInviteCompanyMember(manager, role)) throw new Error("Manager must not invite privileged role " + role);
  }

  const leader = actor("team_leader");
  if (!canInviteCompanyMember(leader, "member", ["team-a"], "team-a")) {
    throw new Error("Team leader should invite a member into their own active team");
  }
  if (canInviteCompanyMember(leader, "member", ["team-a"], "team-b")) {
    throw new Error("Team leader must not invite into another team");
  }
  if (canInviteCompanyMember(leader, "member", ["team-a"], null)) {
    throw new Error("Team leader invitation must specify a trusted team");
  }
  if (canInviteCompanyMember(leader, "team_leader", ["team-a"], "team-a")) {
    throw new Error("Team leader must not invite another team leader");
  }
});
