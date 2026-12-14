const LEAVE_TYPES = new Set(["weekly_day_off", "annual_leave", "public_holiday"]);

export function normalizeCompanyLeaveDays(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 31) return null;
  const dates = new Set(), result = [];
  for (const row of value) {
    const day = row?.date, type = row?.type;
    if (typeof day !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) ||
        !LEAVE_TYPES.has(type) || dates.has(day)) return null;
    const time = new Date(day + "T00:00:00Z");
    if (!Number.isFinite(time.valueOf()) || time.toISOString().slice(0, 10) !== day) return null;
    dates.add(day);
    result.push({ date: day, type });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}
