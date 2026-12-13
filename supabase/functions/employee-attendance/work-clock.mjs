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

// The tenant attendance writer can only start shifts that fit one work date
// at its current minute precision. 24:00 is the end boundary, not a start.
export function supportsSameDayAttendanceSchedule(start, end) {
  const minute = (value, allowEndOfDay) => {
    if (typeof value !== "string") return null;
    if (allowEndOfDay && /^24:00(?::00(?:\.0{1,6})?)?$/.test(value)) return 1440;
    const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,6})?)?$/.exec(value);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const first = minute(start, false), last = minute(end, true);
  return first !== null && last !== null && last > first;
}
