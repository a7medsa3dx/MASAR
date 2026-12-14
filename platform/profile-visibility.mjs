/**
 * Profile and company-directory visibility rules.
 * This module expects trusted viewer, profile, membership, connection and block data.
 */
function sharesActiveCompany(viewerId, subjectId, companyId, memberships) {
  return memberships.some(m => m.userId === viewerId && m.companyId === companyId && m.status === "active") &&
    memberships.some(m => m.userId === subjectId && m.companyId === companyId && m.status === "active");
}
function isConnected(viewerId, subjectId, connections) {
  return connections.some(c => c.status === "accepted" &&
    ((c.requesterId === viewerId && c.recipientId === subjectId) ||
     (c.requesterId === subjectId && c.recipientId === viewerId)));
}
function isBlocked(viewerId, subjectId, blocks) {
  return blocks.some(b =>
    (b.blockerId === viewerId && b.blockedId === subjectId) ||
    (b.blockerId === subjectId && b.blockedId === viewerId)
  );
}

export function canViewProfile({
  viewer, subject, visibility = "private", memberships = [], connections = [], blocks = []
}) {
  if (!viewer?.userId || viewer.status !== "active" ||
      !subject?.userId || subject.status !== "active") return false;
  if (viewer.userId === subject.userId) return true;
  if (isBlocked(viewer.userId, subject.userId, blocks)) return false;
  if (visibility === "public") return true;
  if (visibility === "connections") return isConnected(viewer.userId, subject.userId, connections);
  if (visibility === "company") {
    return memberships.some(m => m.userId === viewer.userId && m.status === "active" &&
      sharesActiveCompany(viewer.userId, subject.userId, m.companyId, memberships));
  }
  return false;
}

export function canListEmployeeOnCompanyPage({
  identity, membership, companyId, employeeDirectoryConsent
}) {
  return Boolean(identity?.status === "active" &&
    membership?.userId === identity.userId &&
    membership?.companyId === companyId &&
    membership?.status === "active" &&
    employeeDirectoryConsent === true);
}
