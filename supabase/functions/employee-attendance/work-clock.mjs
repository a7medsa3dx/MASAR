// Preserve Cairo for the existing attendance path. The new clock accepts
// named zones only, and never silently substitutes the host timezone.
export function attendanceWorkClock(instant, useCompanyCalendar, companyTimezone) {
  const timeZone = useCompanyCalendar ? companyTimezone : "Africa/Cairo";
  if (typeof timeZone !== "string" || timeZone.length > 128 ||
      !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(timeZone)) return null;

  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(instant);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }

  const get = (type) => parts.find(part => part.type === type)?.value;
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const minutes = Number(get("hour")) * 60 + Number(get("minute"));
  return {date, minutes};
}
