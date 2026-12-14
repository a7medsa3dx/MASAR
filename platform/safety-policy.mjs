/**
 * Follow, block and report domain rules.
 * These checks must be repeated by trusted backend handlers and RLS policies.
 */
const REPORT_REASONS = Object.freeze([
  "spam", "harassment", "impersonation", "inappropriate_content", "fraud", "other"
]);

export function canFollow({ actor, target, targetType, targetStatus = "active", blocks = [] }) {
  if (!actor?.userId || actor.status !== "active" || targetStatus !== "active") return false;
  if (!target?.id || !["person", "company"].includes(targetType)) return false;
  if (targetType === "person" && actor.userId === target.id) return false;
  if (blocks.some(b =>
    (b.blockerId === actor.userId && b.blockedId === target.id) ||
    (b.blockerId === target.id && b.blockedId === actor.userId)
  )) return false;
  if (targetType === "person" && target.discoverable !== true) return false;
  if (targetType === "company" && target.public !== true) return false;
  return true;
}

export function canBlock(actorUserId, targetUserId) {
  return Boolean(actorUserId && targetUserId && actorUserId !== targetUserId);
}

export function validateReport({ reporterId, targetId, targetType, reason, details = "" }) {
  if (!reporterId || !targetId || reporterId === targetId) throw new Error("reporter and target must be different valid identities");
  if (!["person", "company", "post", "message"].includes(targetType)) throw new Error("unsupported report target");
  if (!REPORT_REASONS.includes(reason)) throw new Error("unsupported report reason");
  if (typeof details !== "string" || details.length > 2000) throw new Error("report details must be 0-2000 characters");
  return Object.freeze({ reporterId, targetId, targetType, reason, details: details.trim() });
}

export function canViewPublicCompanyPage(company) {
  return Boolean(company && company.status === "active" &&
    company.public === true && company.moderationStatus !== "suspended");
}
