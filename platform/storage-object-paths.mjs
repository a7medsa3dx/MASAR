const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/;

function requireUuid(value, label) {
  if (typeof value !== "string" || !UUID.test(value)) throw new TypeError(`${label} must be a valid UUID`);
  return value.toLowerCase();
}
function requireSegment(value, label) {
  if (typeof value !== "string" || !SAFE_SEGMENT.test(value) || value === "." || value === ".." || value.includes("..")) {
    throw new TypeError(`${label} must be a safe single path segment`);
  }
  return value;
}
function requireImageExtension(extension) {
  const ext = String(extension || "").replace(/^\./, "").toLowerCase();
  if (!/^(png|jpe?g|webp|gif|avif)$/.test(ext)) throw new TypeError("unsupported image extension");
  return ext;
}

export function profileAvatarObjectPath(userId, extension) {
  return `profiles/${requireUuid(userId, "userId")}/avatar.${requireImageExtension(extension)}`;
}
export function companyBrandObjectPath(companyId, assetName) {
  return `companies/${requireUuid(companyId, "companyId")}/brand/${requireSegment(assetName, "assetName")}`;
}
export function companyChatAttachmentObjectPath(companyId, employeeUserId, attachmentId, fileName) {
  return `companies/${requireUuid(companyId, "companyId")}/threads/${requireUuid(employeeUserId, "employeeUserId")}/${requireUuid(attachmentId, "attachmentId")}/${requireSegment(fileName, "fileName")}`;
}
export function employeeSignatureObjectPath(companyId, userId, documentName) {
  return `companies/${requireUuid(companyId, "companyId")}/employees/${requireUuid(userId, "userId")}/${requireSegment(documentName, "documentName")}`;
}
export function personalWallpaperObjectPath(userId, fileName) {
  return `${requireUuid(userId, "userId")}/wallpapers/${requireSegment(fileName, "fileName")}`;
}
