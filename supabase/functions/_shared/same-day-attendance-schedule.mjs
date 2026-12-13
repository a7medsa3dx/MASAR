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
