/**
 * Browser client for the tenant-authorized company member update endpoint.
 *
 * The company ID is accepted only from the server-resolved context provider's
 * fail-closed dashboard gate. This client never falls back to direct profiles
 * writes and rejects confirmations that no longer match the initiating workspace.
 */
import { companyMemberRevision } from "./company-member-revision.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function updateCompanyMemberProfile({
  supabase,
  contextProvider,
  employeeId,
  displayName,
  jobTitle = null,
  active,
  expectedRevision,
  expectedCompanyId,
  accessToken
} = {}) {
  if (typeof supabase?.functions?.invoke !== "function") {
    throw new TypeError("A Supabase functions client is required");
  }
  if (contextProvider?.enabled !== true || typeof contextProvider.getSnapshot !== "function") {
    throw new Error("Company context is not enabled");
  }

  const snapshot = contextProvider.getSnapshot();
  const gate = snapshot?.gate;
  if (gate?.allowed !== true || gate.decision !== "open_dashboard" ||
      snapshot?.authStatus !== "authenticated" || typeof snapshot.userId !== "string" || !UUID.test(snapshot.userId) ||
      typeof gate.companyId !== "string" || !UUID.test(gate.companyId) ||
      !["owner", "admin"].includes(gate.role)) {
    throw new Error("An authorized active company owner/admin context is required");
  }
  if (typeof employeeId !== "string" || !UUID.test(employeeId) ||
      typeof displayName !== "string" || !displayName.trim() ||
      displayName.trim().length > 100 ||
      (jobTitle !== null && jobTitle !== undefined &&
        (typeof jobTitle !== "string" || jobTitle.trim().length > 100)) ||
      typeof active !== "boolean") {
    throw new TypeError("Invalid company member profile details");
  }

  const pinned = expectedRevision !== undefined || expectedCompanyId !== undefined || accessToken !== undefined;
  if (pinned && (!companyMemberRevision(expectedRevision) || gate.companyId !== expectedCompanyId ||
      typeof accessToken !== "string" || !accessToken.trim())) {
    throw new Error("Refresh the authorized employee record before saving");
  }
  const expectedName = displayName.trim();
  const expectedTitle = typeof jobTitle === "string" && jobTitle.trim() ? jobTitle.trim() : null;
  const { data, error } = await supabase.functions.invoke("admin-update-company-member", {
    ...(pinned ? { headers: { Authorization: "Bearer " + accessToken } } : {}),
    body: {
      company_id: gate.companyId,
      employee_id: employeeId,
      display_name: expectedName,
      job_title: expectedTitle,
      active,
      ...(pinned ? { expected_revision: expectedRevision } : {})
    }
  });
  if (error) {
    if (pinned && error.context?.status === 409) {
      let body;
      try { body = await error.context.clone().json(); } catch (_) {}
      if (body?.code === "MEMBERSHIP_CHANGED") {
        throw Object.assign(new Error("Refresh before saving"), { code: body.code });
      }
    }
    throw error;
  }
  if (data?.success !== true) {
    const failure = new Error(data?.error || "Company member update was rejected");
    failure.code = data?.code || "COMPANY_MEMBER_UPDATE_REJECTED";
    throw failure;
  }
  const receipt = data.employee;
  if (receipt?.company_id !== gate.companyId || receipt.user_id !== employeeId ||
      receipt.display_name !== expectedName || receipt.job_title !== expectedTitle ||
      receipt.status !== (active ? "active" : "suspended") ||
      (pinned && (!companyMemberRevision(receipt.updated_at) || receipt.updated_at === expectedRevision))) {
    throw Object.assign(new Error("Company member confirmation did not match this operation"), {
      code: "COMPANY_MEMBER_CONFIRMATION_MISMATCH"
    });
  }
  const current = contextProvider.getSnapshot();
  if (current?.authStatus !== "authenticated" || current.userId !== snapshot.userId ||
      current.gate?.allowed !== true || current.gate.decision !== "open_dashboard" ||
      current.gate.companyId !== gate.companyId || current.gate.role !== gate.role ||
      (pinned && current.company?.active !== snapshot.company?.active)) {
    throw Object.assign(new Error("Company changed while saving employee details"), {
      code: "COMPANY_MEMBER_CONTEXT_CHANGED"
    });
  }
  return receipt;
}
