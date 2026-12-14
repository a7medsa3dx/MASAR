/**
 * Private-first achievement and rating publication contract.
 * Sensitive operational evidence must never be copied into public profile payloads.
 */
const CONFIDENTIAL_KEYS = new Set([
  "customerName", "customerPhone", "customerId", "saleAmount", "salesValue",
  "attendanceRecord", "attendanceDate", "salary", "commission", "internalNote",
  "managerComment", "employeeCode", "reportContent", "chatContent"
]);

export function createPrivateAchievement(input) {
  if (!input || !input.subjectUserId || !input.category || !input.title) {
    throw new Error("achievement requires subject, category and title");
  }
  if (typeof input.title !== "string" || input.title.trim().length > 120) {
    throw new Error("achievement title must be 1-120 characters");
  }
  return Object.freeze({
    id: input.id ?? null,
    subjectUserId: input.subjectUserId,
    category: input.category,
    title: input.title.trim(),
    description: typeof input.description === "string" ? input.description.trim().slice(0, 500) : "",
    visibility: "private",
    publishedAt: null
  });
}

export function publishAchievement(achievement, actorUserId, explicitConsent, publishedAt) {
  if (!achievement || achievement.subjectUserId !== actorUserId) {
    throw new Error("only the subject can publish this achievement");
  }
  if (explicitConsent !== true) throw new Error("explicit publication consent is required");
  if (typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt))) {
    throw new Error("a valid publication timestamp is required");
  }
  return Object.freeze({ ...achievement, visibility: "public", publishedAt });
}

export function toPublicAchievement(achievement) {
  if (!achievement || achievement.visibility !== "public" || !achievement.publishedAt) return null;
  const keys = [...CONFIDENTIAL_KEYS];
  if (keys.some(key => Object.prototype.hasOwnProperty.call(achievement, key))) {
    throw new Error("confidential operational fields cannot be published");
  }
  return Object.freeze({
    id: achievement.id,
    subjectUserId: achievement.subjectUserId,
    category: achievement.category,
    title: achievement.title,
    description: achievement.description,
    publishedAt: achievement.publishedAt
  });
}
