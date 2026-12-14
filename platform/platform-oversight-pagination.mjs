export const PLATFORM_OVERSIGHT_PAGE_SIZE = 100;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|([+-])(\d{2}):(\d{2}))$/;

export function parsePlatformOversightCursor(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "INVALID_BODY" };
  }

  if (Object.hasOwn(body, "offset")) {
    return { ok: false, code: "INVALID_PAGE" };
  }

  if (Object.keys(body).some(key => key !== "cursor")) return { ok: false, code: "INVALID_BODY" };

  if (body.cursor === undefined || body.cursor === null) {
    return { ok: true, cursor: null };
  }

  const cursor = body.cursor;
  if (
    typeof cursor !== "object" ||
    Array.isArray(cursor) ||
    Object.keys(cursor).length !== 2 ||
    typeof cursor.created_at !== "string" ||
    typeof cursor.id !== "string" ||
    !UUID_PATTERN.test(cursor.id) ||
    !TIMESTAMP_PATTERN.test(cursor.created_at)
  ) {
    return { ok: false, code: "INVALID_PAGE" };
  }

  const timestampParts = TIMESTAMP_PATTERN.exec(cursor.created_at);
  if (!timestampParts) return { ok: false, code: "INVALID_PAGE" };
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offsetHourText, offsetMinuteText] = timestampParts;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const daysInMonth = [31, (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);
  if (
    month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59 ||
    offsetHour > 23 || offsetMinute > 59 ||
    !Number.isFinite(new Date(cursor.created_at).getTime())
  ) {
    return { ok: false, code: "INVALID_PAGE" };
  }

  return {
    ok: true,
    cursor: { created_at: cursor.created_at, id: cursor.id.toLowerCase() },
  };
}

export function getPlatformOversightNextCursor(lastCompany, returnedCount) {
  if (returnedCount !== PLATFORM_OVERSIGHT_PAGE_SIZE || !lastCompany) return null;
  return {
    created_at: lastCompany.created_at,
    id: lastCompany.id,
  };
}
