import {
  companyBrandObjectPath,
  companyChatAttachmentObjectPath,
  employeeSignatureObjectPath,
  personalWallpaperObjectPath
} from "./storage-object-paths.mjs";

const COMPANY_ROLES = new Set(["owner", "admin", "manager", "team_leader", "member"]);
const BRAND_ROLES = new Set(["owner", "admin"]);

/**
 * Creates storage path builders only from a ready, server-resolved company
 * session and the independently authenticated user ID.
 * This is a client-side consistency guard; Storage RLS remains authoritative.
 */
export function createCompanyStoragePaths(snapshot, authenticatedUserId) {
  if (!snapshot || snapshot.status !== "ready" || !snapshot.active) {
    throw new Error("An active server-resolved company session is required");
  }

  const active = snapshot.active;
  const actor = active.actor;
  const company = active.company;

  if (!actor || !company ||
      typeof authenticatedUserId !== "string" ||
      !authenticatedUserId.trim() ||
      actor.user_id !== authenticatedUserId ||
      actor.company_id !== company.id ||
      !COMPANY_ROLES.has(actor.role) ||
      company.role !== actor.role) {
    throw new Error("Authenticated user and active company context do not match");
  }

  const companyId = company.id;
  const userId = authenticatedUserId;
  const role = actor.role;

  return Object.freeze({
    companyId,
    userId,
    role,
    brandAsset: (assetName) => {
      if (!BRAND_ROLES.has(role)) throw new Error("Company owner or admin role is required for brand assets");
      return companyBrandObjectPath(companyId, assetName);
    },
    chatAttachment: (employeeUserId, attachmentId, fileName) =>
      companyChatAttachmentObjectPath(companyId, employeeUserId, attachmentId, fileName),
    ownSignature: (documentName) =>
      employeeSignatureObjectPath(companyId, userId, documentName),
    ownWallpaper: (fileName) =>
      personalWallpaperObjectPath(userId, fileName)
  });
}
