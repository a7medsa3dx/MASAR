/** Adapt the private company roster to the legacy employee read-model shape. */
export function toLegacyCompanyEmployee(row) {
  if (!row || typeof row.id !== "string" || !row.id.trim() ||
      typeof row.active !== "boolean") throw new TypeError("Invalid company employee roster row");
  return Object.freeze({
    id: row.id,
    full_name: typeof row.full_name === "string" ? row.full_name : "",
    employee_code: typeof row.employee_code === "string" ? row.employee_code : "",
    job_title: typeof row.job_title === "string" ? row.job_title : null,
    avatar_url: typeof row.avatar_url === "string" ? row.avatar_url : null,
    active: row.active
  });
}
export function toLegacyCompanyEmployees(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Company employee roster must be an array");
  return Object.freeze(rows.map(toLegacyCompanyEmployee));
}
