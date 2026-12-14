const COUNTS = ["interested","no_reply","not_interested","with_them"];

/** Shared preflight only; never treats a valid payload as permission to submit. */
export function checkCompanyEmployeeReportCounts(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Enter report counts.");
  for (const key of ["total_messages",...COUNTS]) {
    if (!Number.isSafeInteger(payload[key]) || payload[key] < 0 || payload[key] > 2147483647) {
      throw new Error("Report counts must be non-negative whole numbers.");
    }
  }
  if (payload.total_messages < 1 || COUNTS.reduce((sum,key)=>sum+payload[key],0) !== payload.total_messages) {
    throw new Error("The four categories must add up to a positive total.");
  }
  return Object.fromEntries(["total_messages",...COUNTS].map(key=>[key,payload[key]]));
}
