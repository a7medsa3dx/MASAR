/**
 * Static migration inventory for legacy employee_code usage in index.html.
 * This scanner classifies source references; it does not alter runtime behavior.
 */
const classifyLine = line => {
  if (/username|oldUsername|currentUsername|accountProfile|empAccountUsername|elNbUsername/.test(line)) {
    return "username_compatibility";
  }
  if (/newEmployeeCode|body:\s*\{\s*employee_code|eq\(["']employee_code|const employee_code|test\(employee_code\)/.test(line)) {
    return "employee_code_input_or_lookup";
  }
  if (/daily_reports|reportEscapeHtml|attendanceRows|sortStaff|STAFF_ORDER|employee_code.*report|report.*employee_code/i.test(line)) {
    return "attendance_or_reporting";
  }
  if (/select\s*\([^)]*employee_code|order\(["']employee_code|employee_code\s*\+|employee_code:\s*route\.employeeCode|\.employee_code/.test(line)) {
    return "employee_directory_or_display";
  }
  return "unclassified";
};

export function scanEmployeeCodeUsage(source) {
  if (typeof source !== "string") throw new TypeError("source must be a string");
  const results = [];
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const matches = [...line.matchAll(/employee_code/g)];
    if (!matches.length) continue;
    results.push(Object.freeze({
      line: index + 1,
      count: matches.length,
      category: classifyLine(line),
      excerpt: line.trim().slice(0, 240)
    }));
  }
  return Object.freeze(results);
}

export function summarizeEmployeeCodeUsage(results) {
  const summary = {};
  for (const item of results) {
    summary[item.category] = (summary[item.category] || 0) + item.count;
  }
  return Object.freeze({
    occurrences: results.reduce((sum, item) => sum + item.count, 0),
    sourceLines: results.length,
    categories: Object.freeze(summary),
    unclassified: results.filter(item => item.category === "unclassified")
  });
}
