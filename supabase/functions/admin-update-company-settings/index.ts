import { supportsSameDayAttendanceSchedule } from "../_shared/same-day-attendance-schedule.mjs";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import { requireTenantRole, resolveTenantActor } from "../_shared/tenant-auth.ts";

import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const ALLOWED_FIELDS = new Set([
  "address", "latitude", "longitude", "allowed_radius_m", "grace_minutes",
  "break_minutes", "timezone", "work_start", "work_end",
  "manager_logo_url", "employee_logo_url",
  "late_check_in_enabled", "late_check_in_amount",
  "early_check_out_enabled", "early_check_out_amount",
  "daily_report_deduction_enabled", "daily_report_activation_date",
  "daily_report_deduction_amount",
]);

function reviewedPreviewOrigin() {
  return Deno.env.get("TENANT_COMPANY_WORK_SCHEDULE_REVIEW_ENABLED") === "true" &&
    Deno.env.get("TENANT_EMPLOYEE_ATTENDANCE_COMPANY_CALENDAR_ENABLED") === "true"
    ? allowStagingPreviewOrigin((name) => Deno.env.get(name)) : null;
}
function corsHeaders(req: Request, pairedPreview: string | null) {
  const origin = req.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin) || origin === pairedPreview) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function validTime(value: unknown) {
  return value === null || (typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));
}

const priorTime = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && /^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?|24:00(?::00(?:\.0{1,6})?)?)$/.test(value));
function reviewedSchedule(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { work_start, work_end, timezone } = value as Record<string, unknown>;
  if (Object.keys(value).length !== 3 || !priorTime(work_start) || !priorTime(work_end) ||
      !(timezone === null || (typeof timezone === "string" && /^[a-zA-Z0-9_+./-]{1,128}$/.test(timezone)))) return null;
  return { work_start, work_end, timezone };
}

const wholeMinuteMatches = (stored: string | null, proposed: unknown) =>
  typeof proposed === "string" && (stored === proposed ||
    (typeof stored === "string" && stored.slice(0, 5) === proposed && /^:00(?:\.0{1,6})?$/.test(stored.slice(5))));

function validTimezone(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function validLogoUrl(value: unknown, supabaseUrl: string) {
  if (value === null) return true;
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const candidate = new URL(value);
    return candidate.protocol === "https:" &&
      candidate.origin === new URL(supabaseUrl).origin &&
      candidate.pathname.startsWith("/storage/v1/object/public/company-media/") &&
      !candidate.search && !candidate.hash;
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const pairedPreview = reviewedPreviewOrigin();
  const cors = corsHeaders(req, pairedPreview);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
    if (Deno.env.get("TENANT_COMPANY_SETTINGS_ENABLED") !== "true") {
      return respond({ code: "COMPANY_SETTINGS_NOT_ENABLED", error: "Company workspace settings are not enabled yet." }, 403);
    }
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("admin-update-company-settings missing required environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);

    const rawBody = await readLimitedRequestBody(req, 16384);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return respond({ error: "Invalid JSON body." }, 400); }
    const companyId = body.company_id;
    if (
      companyId !== undefined && companyId !== null &&
      (typeof companyId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId))
    ) return respond({ error: "Invalid company selection." }, 400);

    const hasScheduleReview = Object.hasOwn(body, "expected_work_schedule");
    if (pairedPreview && req.headers.get("Origin") === pairedPreview && !hasScheduleReview) {
      return respond({ code: "COMPANY_WORK_SCHEDULE_REVIEW_REQUIRED", error: "Only reviewed schedule changes are available from this preview." }, 403);
    }
    const updates: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body ?? {})) {
      if (key === "company_id" || key === "expected_work_schedule") continue;
      if (!ALLOWED_FIELDS.has(key)) return respond({ error: "Unsupported company setting." }, 400);
      updates[key] = value;
    }
    if (Object.keys(updates).length === 0) return respond({ error: "No settings were provided." }, 400);

    const stringRules: Array<[string, number]> = [["address", 200]];
    for (const [field, maxLength] of stringRules) {
      if (field in updates && (typeof updates[field] !== "string" || !(updates[field] as string).trim() || (updates[field] as string).trim().length > maxLength)) {
        return respond({ error: "Invalid address." }, 400);
      }
    }

    for (const field of ["latitude", "longitude"]) {
      if (field in updates && updates[field] !== null &&
          (typeof updates[field] !== "number" || !Number.isFinite(updates[field] as number) ||
            (field === "latitude" ? Math.abs(updates[field] as number) > 90 : Math.abs(updates[field] as number) > 180))) {
        return respond({ error: "Invalid company coordinates." }, 400);
      }
    }
    if (("latitude" in updates) !== ("longitude" in updates)) {
      return respond({ error: "Latitude and longitude must be updated together." }, 400);
    }

    const integerRanges: Record<string, [number, number]> = {
      allowed_radius_m: [10, 5000],
      grace_minutes: [0, 120],
      break_minutes: [0, 600],
    };
    for (const [field, [min, max]] of Object.entries(integerRanges)) {
      if (field in updates && (!Number.isInteger(updates[field]) || (updates[field] as number) < min || (updates[field] as number) > max)) {
        return respond({ error: "Invalid numeric company setting." }, 400);
      }
    }

    if ("timezone" in updates && !validTimezone(updates.timezone)) return respond({ error: "Invalid timezone." }, 400);
    for (const field of ["work_start", "work_end"]) {
      if (field in updates && !validTime(updates[field]) && !(field === "work_end" && updates[field] === "24:00")) {
        return respond({ error: "Working hours must use HH:MM or be empty." }, 400);
      }
    }
    for (const field of ["manager_logo_url", "employee_logo_url"]) {
      if (field in updates && !validLogoUrl(updates[field], url)) return respond({ error: "Logo must be stored in the company's public media bucket." }, 400);
    }

    for (const field of ["late_check_in_enabled", "early_check_out_enabled", "daily_report_deduction_enabled"]) {
      if (field in updates && typeof updates[field] !== "boolean") return respond({ error: "Invalid deduction toggle." }, 400);
    }
    for (const field of ["late_check_in_amount", "early_check_out_amount", "daily_report_deduction_amount"]) {
      if (field in updates && (typeof updates[field] !== "number" || !Number.isFinite(updates[field] as number) || (updates[field] as number) < 0)) {
        return respond({ error: "Deduction amounts must be zero or greater." }, 400);
      }
    }
    if (updates.daily_report_deduction_enabled === true &&
        "daily_report_deduction_amount" in updates &&
        (updates.daily_report_deduction_amount as number) <= 0) {
      return respond({ error: "Daily report deduction must be greater than zero when enabled." }, 400);
    }
    if ("daily_report_activation_date" in updates && updates.daily_report_activation_date !== null) {
      const dateValue = updates.daily_report_activation_date;
      if (typeof dateValue !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue) ||
          Number.isNaN(Date.parse(dateValue)) ||
          new Date(dateValue).toISOString().slice(0, 10) !== dateValue) {
        return respond({ error: "Invalid daily report activation date." }, 400);
      }
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const resolution = await resolveTenantActor(
      admin,
      authData.user.id,
      typeof companyId === "string" ? companyId : null,
    );
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({ code: resolution.code, error: "Active company membership is required." }, status);
    }
    if (!requireTenantRole(resolution.actor, ["owner", "admin"])) {
      return respond({ error: "Only a company owner or admin can update workspace settings." }, 403);
    }

    const changesHours = "work_start" in updates || "work_end" in updates;
    let useCompanyCalendar = false;
    if (changesHours && Deno.env.get("TENANT_EMPLOYEE_ATTENDANCE_COMPANY_CALENDAR_ENABLED") === "true") {
      const { data: companyIdentity, error: companyIdentityError } = await admin.from("companies")
        .select("slug").eq("id", resolution.actor.companyId).maybeSingle();
      if (companyIdentityError || typeof companyIdentity?.slug !== "string" || !companyIdentity.slug) {
        return respond({ code: "COMPANY_SETTINGS_NOT_READY", error: "Unable to verify the selected workspace." }, 409);
      }
      useCompanyCalendar = companyIdentity.slug !== "el-lithy-group";
    }
    if (useCompanyCalendar) {
      // Require an explicit company and write the reviewed pair together. A
      // partial update could combine with a concurrent save into an invalid shift.
      if (typeof companyId !== "string") {
        return respond({ code: "COMPANY_SELECTION_REQUIRED", error: "Select the company before changing working hours." }, 409);
      }
      if (!("work_start" in updates) || !("work_end" in updates) ||
          !supportsSameDayAttendanceSchedule(updates.work_start, updates.work_end)) {
        return respond({ code: "COMPANY_ATTENDANCE_SHIFT_REQUIRES_REVIEW",
          error: "Set both working hours in the same day. Use 24:00 for an end at midnight." }, 400);
      }
    } else if (updates.work_end === "24:00") {
      return respond({ error: "Working hours must use HH:MM or be empty." }, 400);
    }

    const reviewRequired = useCompanyCalendar && Deno.env.get("TENANT_COMPANY_WORK_SCHEDULE_REVIEW_ENABLED") === "true";
    if (hasScheduleReview && !reviewRequired) {
      return respond({ code: "COMPANY_WORK_SCHEDULE_REVIEW_NOT_ENABLED", error: "Reviewed hours are not enabled for this workspace." }, 403);
    }
    if (reviewRequired) {
      const expected = reviewedSchedule(body.expected_work_schedule);
      if (!expected || Object.keys(updates).length !== 2) {
        return respond({ code: "COMPANY_WORK_SCHEDULE_REVIEW_REQUIRED",
          error: "Review this company's working hours and confirm only the new hours." }, 400);
      }
      if (wholeMinuteMatches(expected.work_start, updates.work_start) && wholeMinuteMatches(expected.work_end, updates.work_end)) {
        return respond({ code: "COMPANY_WORK_SCHEDULE_UNCHANGED", error: "Working hours have not changed." }, 400);
      }
      let guarded = admin.from("company_workspace_settings")
        .update({ work_start: updates.work_start, work_end: updates.work_end, updated_at: new Date().toISOString() })
        .eq("company_id", resolution.actor.companyId);
      for (const [key, value] of Object.entries(expected)) {
        guarded = value === null ? guarded.is(key, null) : guarded.eq(key, value);
      }
      const { data: saved, error } = await guarded.select("company_id,work_start,work_end,timezone").maybeSingle();
      if (error || (saved && (saved.company_id !== resolution.actor.companyId || saved.timezone !== expected.timezone ||
          !wholeMinuteMatches(saved.work_start, updates.work_start) || !wholeMinuteMatches(saved.work_end, updates.work_end)))) {
        return respond({ code: "COMPANY_WORK_SCHEDULE_SAVE_UNCONFIRMED", error: "Save could not be confirmed. Reload the schedule before retrying." }, 500);
      }
      if (!saved) return respond({ code: "COMPANY_WORK_SCHEDULE_STALE", error: "Working hours or timezone changed. Review the current schedule." }, 409);
      return respond({ success: true, work_schedule: saved });
    }

    const { data: currentSettings, error: currentSettingsError } = await admin
      .from("company_workspace_settings")
      .select("daily_report_deduction_enabled, daily_report_deduction_amount")
      .eq("company_id", resolution.actor.companyId)
      .maybeSingle();
    if (currentSettingsError) {
      console.error("admin-update-company-settings current settings lookup failed", currentSettingsError);
      return respond({ error: "Unable to load current company settings." }, 500);
    }
    if (!currentSettings) {
      return respond({ code: "COMPANY_SETTINGS_NOT_READY", error: "Workspace settings are not initialized." }, 409);
    }
    const effectiveDailyReportEnabled = "daily_report_deduction_enabled" in updates
      ? updates.daily_report_deduction_enabled
      : currentSettings.daily_report_deduction_enabled;
    const effectiveDailyReportAmount = "daily_report_deduction_amount" in updates
      ? updates.daily_report_deduction_amount
      : currentSettings.daily_report_deduction_amount;
    if (effectiveDailyReportEnabled === true &&
        (typeof effectiveDailyReportAmount !== "number" || effectiveDailyReportAmount <= 0)) {
      return respond({ error: "Daily report deduction must be greater than zero when enabled." }, 400);
    }

    const { data, error } = await admin.from("company_workspace_settings")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("company_id", resolution.actor.companyId)
      .select("company_id, address, latitude, longitude, allowed_radius_m, grace_minutes, break_minutes, timezone, work_start, work_end, manager_logo_url, employee_logo_url, late_check_in_enabled, late_check_in_amount, early_check_out_enabled, early_check_out_amount, daily_report_deduction_enabled, daily_report_activation_date, daily_report_deduction_amount")
      .maybeSingle();

    if (error) {
      console.error("admin-update-company-settings save failed", error);
      return respond({ error: "Unable to save company settings." }, 500);
    }
    if (!data) return respond({ code: "COMPANY_SETTINGS_NOT_READY", error: "Workspace settings are not initialized." }, 409);

    return respond({ success: true, company_settings: data });
  } catch (error) {
    console.error("admin-update-company-settings error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
