/**
 * Connection and direct-message eligibility rules.
 * This module is a domain contract only; server handlers must load trusted identities,
 * memberships, connection rows and block rows before evaluating every operation.
 */
const CONNECTION_STATES = Object.freeze(["pending", "accepted", "declined", "cancelled"]);

function isBlocked(userA, userB, blocks) {
  return blocks.some(b =>
    (b.blockerId === userA && b.blockedId === userB) ||
    (b.blockerId === userB && b.blockedId === userA)
  );
}

function shareActiveCompany(userA, userB, memberships) {
  const a = memberships.filter(m => m.userId === userA && m.status === "active");
  const b = new Set(memberships.filter(m => m.userId === userB && m.status === "active").map(m => m.companyId));
  return a.some(m => b.has(m.companyId));
}

/**
 * @param {{
 *   requester: { userId: string, status: string },
 *   recipient: { userId: string, status: string },
 *   recipientPolicy: string,
 *   memberships?: Array<{ userId: string, companyId: string, status: string }>,
 *   blocks?: Array<{ blockerId: string, blockedId: string }>
 * }} input
 */
export function canRequestConnection({ requester, recipient, recipientPolicy, memberships = [], blocks = [] }) {
  if (!requester?.userId || !recipient?.userId || requester.userId === recipient.userId) return false;
  if (requester.status !== "active" || recipient.status !== "active") return false;
  if (isBlocked(requester.userId, recipient.userId, blocks)) return false;
  if (recipientPolicy === "nobody") return false;
  if (recipientPolicy === "company_only") {
    return shareActiveCompany(requester.userId, recipient.userId, memberships);
  }
  return recipientPolicy === "any_teamhub_user";
}

export function transitionConnection(connection, nextStatus, actorUserId) {
  if (!connection || !connection.requesterId || !connection.recipientId ||
      connection.requesterId === connection.recipientId ||
      !CONNECTION_STATES.includes(connection.status)) {
    throw new Error("invalid connection");
  }
  const { requesterId, recipientId, status } = connection;
  const allowed = status === "pending"
    ? (actorUserId === requesterId ? ["cancelled"] :
       actorUserId === recipientId ? ["accepted", "declined"] : [])
    : status === "accepted" && (actorUserId === requesterId || actorUserId === recipientId)
      ? ["cancelled"] : [];
  if (!allowed.includes(nextStatus)) throw new Error("connection transition not permitted");
  return Object.freeze({ ...connection, status: nextStatus });
}

export function canStartConversation({
  userA, userB, accounts = [], memberships = [], connection = null, blocks = []
}) {
  if (!userA || !userB || userA === userB || isBlocked(userA, userB, blocks)) return false;
  const activeAccounts = new Set(accounts.filter(a => a.status === "active").map(a => a.userId));
  if (!activeAccounts.has(userA) || !activeAccounts.has(userB)) return false;
  if (shareActiveCompany(userA, userB, memberships)) return true;
  return Boolean(connection &&
    connection.status === "accepted" &&
    ((connection.requesterId === userA && connection.recipientId === userB) ||
     (connection.requesterId === userB && connection.recipientId === userA)));
}

export function canReadConversationMessage(userId, conversationMemberIds, accountStatus = "active") {
  return Boolean(userId && accountStatus === "active" &&
    Array.isArray(conversationMemberIds) && conversationMemberIds.includes(userId));
}
