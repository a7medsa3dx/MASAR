
import { attendanceWorkClock } from "./work-clock.mjs";
import { supportsSameDayAttendanceSchedule } from "../_shared/same-day-attendance-schedule.mjs";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import { requireTenantRole, resolveTenantActor } from "../_shared/tenant-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const respond = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function timeMinutes(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
) {
  const radians = (value: number) => value * Math.PI / 180;
  const earthRadius = 6371000;

  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) *
    Math.cos(radians(lat2)) *
    Math.sin(dLon / 2) ** 2;

  return 2 * earthRadius *
    Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// التحقق من موقع الموظف للحضور المكتبي فقط
function validateOfficeLocation(
  latitude: unknown,
  longitude: unknown,
  accuracy: unknown,
  settings: {
    latitude: number | null;
    longitude: number | null;
  }
) {
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 || latitude > 90 ||
    longitude < -180 || longitude > 180
  ) {
    return {
      valid: false as const,
      status: 400,
      error: "إحداثيات الموقع غير صحيحة",
    };
  }

  if (
    typeof accuracy !== "number" ||
    !Number.isFinite(accuracy) ||
    accuracy < 0
  ) {
    return {
      valid: false as const,
      status: 400,
      error: "تعذر قراءة دقة تحديد الموقع.",
    };
  }

  if (accuracy > 100) {
    return {
      valid: false as const,
      status: 400,
      error: `دقة GPS الحالية ${Math.round(accuracy)} متر. المطلوب 100 متر أو أقل.`,
    };
  }

  if (
    settings.latitude === null ||
    settings.longitude === null
  ) {
    return {
      valid: false as const,
      status: 400,
      error: "لم يتم تحديد موقع مقر الشركة بعد",
    };
  }

  const distance = distanceMeters(
    latitude,
    longitude,
    Number(settings.latitude),
    Number(settings.longitude)
  );

  if (distance > 70) {
    return {
      valid: false as const,
      status: 403,
      error: `أنت خارج نطاق الشركة. المسافة الحالية ${Math.round(distance)} متر. النطاق المسموح 70 مترًا.`,
    };
  }

  return {
    valid: true as const,
    latitude,
    longitude,
    distance: Math.round(distance),
  };
}

// مواعيد العمل الخاصة بيوم الجمعة
const fridaySchedules: Record<string, {
  work_start: string;
  work_end: string;
}> = {
  EMP001: {
    work_start: "14:00",
    work_end: "22:00",
  },
  EMP002: {
    work_start: "14:00",
    work_end: "22:00",
  },
  EMP003: {
    work_start: "13:00",
    work_end: "19:00",
  },
  EMP004: {
    work_start: "13:00",
    work_end: "19:00",
  },
  EMP005: {
    work_start: "13:00",
    work_end: "19:00",
  },
};

// الموظفون المسموح لهم بتسجيل مأمورية خارج المكتب

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "طريقة الطلب غير مسموحة" }, 405);
  }

  try {
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return respond({ error: "يجب تسجيل الدخول أولاً" }, 401);
    }

    const token = authorization.slice(7);

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authClient = createClient(url, anonKey);

    const { data: authData, error: authError } =
      await authClient.auth.getUser(token);

    if (authError || !authData.user) {
      return respond({ error: "جلسة الدخول غير صالحة" }, 401);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const rawBody = await readLimitedRequestBody(req, 4096);
    if (rawBody === null) {
      return respond({ code: "REQUEST_TOO_LARGE", error: "حجم الطلب أكبر من المسموح" }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "بيانات الطلب غير صالحة" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "بيانات الطلب غير صالحة" }, 400);
    }
    const { action: rawAction, latitude, longitude, accuracy, company_id } = body;
    const action = typeof rawAction === "string" ? rawAction : "";
    const tenantCalendarEnabled = Deno.env.get("TENANT_EMPLOYEE_ATTENDANCE_COMPANY_CALENDAR_ENABLED") === "true";
    const historyCalendar = action === "history_calendar";
    if (historyCalendar && !tenantCalendarEnabled) {
      return respond({ code: "ATTENDANCE_CALENDAR_UNAVAILABLE", error: "تقويم الحضور غير متاح" }, 404);
    }
    const enforceCompanyModule = tenantCalendarEnabled ||
      Deno.env.get("TENANT_EMPLOYEE_ATTENDANCE_MODULE_GATE_ENABLED") === "true";
    if ((action === "status" || enforceCompanyModule) && typeof company_id !== "string") {
      return respond({ error: "اختيار الشركة مطلوب لعرض حالة الحضور" }, 400);
    }
    if (
      company_id !== undefined &&
      company_id !== null &&
      (typeof company_id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company_id))
    ) {
      return respond({ error: "اختيار الشركة غير صحيح" }, 400);
    }

    const tenantResolution = await resolveTenantActor(
      admin,
      authData.user.id,
      typeof company_id === "string" ? company_id : null,
    );
    if (!tenantResolution.ok) {
      const status = tenantResolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return respond({
        code: tenantResolution.code,
        error: "الحساب أو عضوية الشركة غير نشطة أو غير مصرح بها",
      }, status);
    }
    const actor = tenantResolution.actor;
    if (!requireTenantRole(actor, ["member"])) {
      return respond({ error: "هذه الخدمة متاحة للموظفين النشطين فقط" }, 403);
    }

    // Off by default pending isolated rollout. In tenant mode no omitted company
    // or unsupported/missing settings authorize an attendance request.
    // The history calendar discloses only a date and zone to a verified member;
    // a disabled module does not erase previously recorded history.
    if (enforceCompanyModule && !historyCalendar) {
      const { data: enabled, error: moduleError } = await admin.rpc("check_company_employee_attendance_module", {
        p_actor: authData.user.id,
        p_company: actor.companyId,
      });
      if (moduleError || enabled !== true) {
        return respond({ code: "COMPANY_ATTENDANCE_UNAVAILABLE", error: "الحضور غير متاح في الشركة المحددة" }, 403);
      }
    }

    const { data: companyIdentity, error: companyIdentityError } = await admin
      .from("companies")
      .select("slug")
      .eq("id", actor.companyId)
      .maybeSingle();
    if (companyIdentityError || !companyIdentity) {
      return respond({ error: "تعذر التحقق من الشركة المحددة" }, 403);
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id, active, full_name")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profileError || !profile || profile.active !== true) {
      return respond({ error: "الحساب غير نشط أو غير مصرح له" }, 403);
    }

    const allowedActions = [
      "status",
      "history_calendar",
      "check_in",
      "offsite_check_in",
      "check_out",
      "break_start",
      "break_end",
    ];

    if (!allowedActions.includes(action)) {
      return respond({ error: "نوع العملية غير صحيح" }, 400);
    }

    // Do not move the legacy company's existing dates or Friday rules.
    const useCompanyCalendar = tenantCalendarEnabled && companyIdentity.slug !== "el-lithy-group";
    const attendanceSettingsFields = useCompanyCalendar
      ? "latitude, longitude, work_start, work_end, grace_minutes, late_check_in_enabled, late_check_in_amount, early_check_out_enabled, early_check_out_amount, timezone"
      : "latitude, longitude, work_start, work_end, grace_minutes, late_check_in_enabled, late_check_in_amount, early_check_out_enabled, early_check_out_amount";
    type AttendanceSettings = {
      latitude: number | null;
      longitude: number | null;
      work_start: string | null;
      work_end: string | null;
      grace_minutes: number | null;
      late_check_in_enabled: boolean | null;
      late_check_in_amount: number | string | null;
      early_check_out_enabled: boolean | null;
      early_check_out_amount: number | string | null;
      timezone?: unknown;
    };

    // تحميل إعدادات الشركة
    const { data: settings, error: settingsError } = await admin
      .from("company_workspace_settings")
      .select(attendanceSettingsFields)
      .eq("company_id", actor.companyId)
      .maybeSingle()
      .overrideTypes<AttendanceSettings | null, { merge: false }>();

    if (settingsError || !settings) {
      console.error("Settings error:", settingsError);

      return respond({
        error: "تعذر تحميل إعدادات الشركة"
      }, 500);
    }

    const clockInstant = new Date();
    const clock = attendanceWorkClock(
      clockInstant,
      useCompanyCalendar,
      "timezone" in settings ? settings.timezone : undefined,
    );
    if (!clock) {
      return respond({
        code: "COMPANY_ATTENDANCE_TIMEZONE_INVALID",
        error: "لم يتم ضبط المنطقة الزمنية للشركة بشكل صحيح",
      }, 409);
    }
    const { date, minutes } = clock;
    if (historyCalendar) {
      return respond({
        success: true, company_id: actor.companyId, work_date: date,
        time_zone: useCompanyCalendar && "timezone" in settings ? settings.timezone : "Africa/Cairo",
      });
    }
    // A browser preflight may have run before company midnight while GPS was pending.
    // Do not write into a different work date than the one it reviewed.
    if (action !== "status" && body.expected_work_date !== undefined && body.expected_work_date !== date) {
      return respond({
        code: "COMPANY_ATTENDANCE_WORK_DATE_CHANGED",
        error: "اتغير تاريخ يوم العمل. حدّث الصفحة وحاول مرة أخرى.",
      }, 409);
    }

    const startsAttendance = action === "check_in" || action === "offsite_check_in";

    // تحميل صلاحيات المهام التي يديرها المالك فقط
    const { data: taskSettings, error: taskSettingsError } = await admin
      .from("employee_task_settings")
      .select("setting_key, setting_value, effective_from")
      .eq("company_id", actor.companyId)
      .eq("employee_id", profile.id)
      .lte("effective_from", date)
      .order("effective_from", { ascending: false });

    if (taskSettingsError) {
      console.error("Employee task settings error:", taskSettingsError);
      return respond({ error: "تعذر تحميل صلاحيات الموظف" }, 500);
    }

    const taskEnabled = (key: string, fallback: boolean) => {
      const setting = (taskSettings || []).find((item: any) => item.setting_key === key);
      if (!setting || setting.setting_value === null) return fallback;
      return setting.setting_value === true;
    };

    const registerAttendanceDeduction = async (
      attendanceId: string,
      deductionType: "late_check_in" | "early_check_out",
      deductionMinutes: number,
      reason: string
    ) => {
      if (deductionMinutes <= 0 || !taskEnabled("attendance_deductions_enabled", true)) return;
      const policy = settings;
      const enabled = deductionType === "late_check_in"
        ? policy?.late_check_in_enabled
        : policy?.early_check_out_enabled;
      const amount = Number(deductionType === "late_check_in"
        ? policy?.late_check_in_amount
        : policy?.early_check_out_amount);
      if (!enabled || !Number.isFinite(amount) || amount <= 0) return;
      const { error: deductionError } = await admin.from("employee_deductions").insert({
        company_id: actor.companyId,
        employee_id: profile.id,
        report_date: date,
        amount,
        reason,
        deduction_type: deductionType,
        minutes: deductionMinutes,
        source_id: attendanceId,
      });
      if (deductionError) console.error("Attendance deduction insert error:", deductionError);
    };

    if (
      !taskEnabled("attendance_enabled", true) &&
      (action === "check_in" || action === "offsite_check_in")
    ) {
      return respond({ error: "تسجيل الحضور غير مفعّل لحسابك بقرار الإدارة. يمكنك إكمال الانصراف إذا كان لديك حضور مفتوح." }, 403);
    }

    const offsiteFallback = false;
    const offsiteAllowed = taskEnabled("offsite_mission_enabled", offsiteFallback);

    // تحديد يوم الأسبوع حسب تاريخ العمل المحلي
    const [year, month, day] = date.split("-").map(Number);

    const dayOfWeek = new Date(
      Date.UTC(year, month - 1, day, 12)
    ).getUTCDay();

    const isFriday = dayOfWeek === 5;

    // تحميل جدول عمل الموظف
    const { data: schedule, error: scheduleError } = await admin
      .from("employee_work_schedules")
      .select("work_start, work_end, grace_minutes, active")
      .eq("company_id", actor.companyId)
      .eq("employee_id", profile.id)
      .maybeSingle();

    if (scheduleError) {
      console.error("Schedule error:", scheduleError);

      return respond({
        error: "تعذر تحميل جدول عمل الموظف"
      }, 500);
    }

    if (schedule && schedule.active === false) {
      return respond({
        error: "جدول عمل الموظف غير نشط"
      }, 403);
    }

    // مواعيد الجمعة تتقدم على الجدول الأسبوعي المعتاد
    const fridaySchedule = isFriday && companyIdentity.slug === "el-lithy-group"
      ? fridaySchedules[actor.employeeCode || ""]
      : null;

    const workStart =
      fridaySchedule?.work_start ||
      schedule?.work_start ||
      settings.work_start;

    const workEnd =
      fridaySchedule?.work_end ||
      schedule?.work_end ||
      settings.work_end;

    if (!workStart || !workEnd) {
      return respond({
        error: "لم يتم تحديد مواعيد العمل لهذا الموظف"
      }, 400);
    }

    const grace = Number(
      schedule?.grace_minutes ??
      settings.grace_minutes ??
      15
    );

    // التحقق من وجود إجازة معتمدة
    const { data: dayOff, error: dayOffError } = await admin
      .from("employee_days_off")
      .select("id, reason")
      .eq("company_id", actor.companyId)
      .eq("employee_id", profile.id)
      .eq("leave_date", date)
      .maybeSingle();

    if (dayOffError) {
      console.error("Day off check error:", dayOffError);

      return respond({
        error: "تعذر التحقق من إجازة الموظف. حاول مرة أخرى."
      }, 500);
    }

    if (
      dayOff &&
      (action === "check_in" || action === "offsite_check_in")
    ) {
      return respond({
        error: "لديك إجازة معتمدة اليوم. لا يلزم تسجيل الحضور."
      }, 403);
    }

    // No overnight row reconciliation yet. Protect new company-calendar
    // starts without changing legacy Cairo/Friday or same-day completions.
    const unsupportedSchedule = useCompanyCalendar && !supportsSameDayAttendanceSchedule(workStart, workEnd);

    // منع تسجيل الحضور بعد نهاية الدوام
    if (
      startsAttendance && !unsupportedSchedule &&
      minutes > timeMinutes(workEnd)
    ) {
      return respond({
        error: "انتهى موعد العمل لهذا اليوم"
      }, 400);
    }

    // تحميل سجل حضور اليوم
    const { data: record, error: recordError } = await admin
      .from("attendance")
      .select("*")
      .eq("company_id", actor.companyId)
      .eq("employee_id", profile.id)
      .eq("work_date", date)
      .maybeSingle();

    if (recordError) {
      console.error("Attendance lookup error:", recordError);

      return respond({
        error: "تعذر التحقق من سجل الحضور"
      }, 500);
    }

    // A prior or unresolved open row is not today's row. Only block a new
    // start; completing or replaying an existing exact-day row is unchanged.
    let shiftReviewRequired = false;
    if (useCompanyCalendar && !record && (startsAttendance || action === "status")) {
      const { data: otherOpen, error: otherOpenError } = await admin.from("attendance")
        .select("id")
        .eq("company_id", actor.companyId)
        .eq("employee_id", profile.id)
        .not("check_in", "is", null)
        .is("check_out", null)
        .or(`work_date.neq.${date},work_date.is.null`)
        .limit(1);
      if (otherOpenError || !Array.isArray(otherOpen)) {
        return respond({
          code: "COMPANY_ATTENDANCE_OPEN_SHIFT_UNCONFIRMED",
          error: "تعذر التأكد من عدم وجود وردية مفتوحة. حدّث الصفحة وحاول مرة أخرى.",
        }, 503);
      }
      shiftReviewRequired = otherOpen.length > 0;
      if (shiftReviewRequired && startsAttendance) {
        return respond({
          code: "COMPANY_ATTENDANCE_OPEN_SHIFT_REQUIRES_REVIEW",
          error: "فيه وردية سابقة مفتوحة. اطلب من الإدارة مراجعتها قبل تسجيل حضور جديد.",
        }, 409);
      }
    }

    if (action === "status") {
      const endMinutes = timeMinutes(workEnd);
      return respond({
        success: true,
        company_id: actor.companyId,
        work_date: date,
        ...(shiftReviewRequired ? { prior_shift_review_required: true } : {}),
        offsite_check_in_available: Boolean(!shiftReviewRequired && !unsupportedSchedule && offsiteAllowed && taskEnabled("attendance_enabled", true) &&
          !dayOff && !record?.check_in && Number.isFinite(endMinutes) && minutes <= endMinutes),
        checkout_reminder_due: Boolean(record?.check_in && !record?.check_out && !unsupportedSchedule &&
          Number.isFinite(endMinutes) && minutes >= endMinutes),
      });
    }

    if (startsAttendance && unsupportedSchedule && !(action === "check_in" && record?.check_in)) {
      return respond({
        code: "COMPANY_ATTENDANCE_SHIFT_REQUIRES_REVIEW",
        error: "لا يمكن بدء الحضور بهذا الجدول. اطلب من الإدارة مراجعة بداية ونهاية الوردية.",
      }, 409);
    }

    const now = (useCompanyCalendar ? clockInstant : new Date()).toISOString();

    // ==========================================
    // تسجيل الحضور من المكتب
    // ==========================================
    if (action === "check_in") {
      if (record) {
        if (record.check_in) {
          return respond({
            success: true,
            company_id: actor.companyId,
            message: "الحضور مسجل بالفعل اليوم",
            attendance_type: record.attendance_type || "office",
            late_minutes: Number(record.late_minutes || 0),
            already_recorded: true,
          });
        }
        return respond({ error: "يوجد سجل حضور اليوم لكنه غير مكتمل. تواصل مع الإدارة." }, 409);
      }

      const location = validateOfficeLocation(
        latitude,
        longitude,
        accuracy,
        settings
      );

      if (!location.valid) {
        return respond({
          error: location.error
        }, location.status);
      }

      const lateMinutes =
        minutes > timeMinutes(workStart) + grace
          ? minutes - timeMinutes(workStart) - grace
          : 0;

      const { data: attendanceRow, error } = await admin.from("attendance").insert({
        company_id: actor.companyId,
        employee_id: profile.id,
        work_date: date,
        check_in: now,
        check_in_lat: location.latitude,
        check_in_lon: location.longitude,
        late_minutes: lateMinutes,
        status: "present",
        attendance_type: "office",
      }).select("id").single();

      if (error) {
        console.error("Check-in insert error:", error);

        return respond({
          error: "تعذر تسجيل الحضور. ربما تم تسجيله بالفعل."
        }, 409);
      }

      await registerAttendanceDeduction(
        attendanceRow.id,
        "late_check_in",
        lateMinutes,
        "تأخير الحضور عن الموعد المحدد"
      );

      return respond({
        success: true,
        company_id: actor.companyId,
        message: "تم تسجيل الحضور من المكتب بنجاح",
        attendance_type: "office",
        late_minutes: lateMinutes,
        distance_meters: location.distance,
      });
    }

    // ==========================================
    // تسجيل بداية مأمورية خارج المكتب
    // ==========================================
    if (action === "offsite_check_in") {
      if (!offsiteAllowed) {
        return respond({
          error: "غير مصرح لك بتسجيل مأمورية خارج المكتب"
        }, 403);
      }

      if (record) {
        return respond({
          error: "تم تسجيل الحضور بالفعل اليوم"
        }, 409);
      }

      const lateMinutes =
        minutes > timeMinutes(workStart) + grace
          ? minutes - timeMinutes(workStart) - grace
          : 0;

      const { data: attendanceRow, error } = await admin.from("attendance").insert({
        company_id: actor.companyId,
        employee_id: profile.id,
        work_date: date,
        check_in: now,
        check_in_lat: null,
        check_in_lon: null,
        late_minutes: lateMinutes,
        status: "present",
        attendance_type: "offsite",
      }).select("id").single();

      if (error) {
        console.error("Offsite check-in insert error:", error);

        return respond({
          error: "تعذر تسجيل بداية المأمورية. ربما تم تسجيل الحضور بالفعل."
        }, 409);
      }

      await registerAttendanceDeduction(
        attendanceRow.id,
        "late_check_in",
        lateMinutes,
        "تأخير الحضور للمأمورية عن الموعد المحدد"
      );

      return respond({
        success: true,
        company_id: actor.companyId,
        message: "تم تسجيل بداية المأمورية الخارجية بنجاح",
        attendance_type: "offsite",
        late_minutes: lateMinutes,
      });
    }

    // ==========================================
    // العمليات التالية تتطلب وجود سجل حضور
    // ==========================================
    if (!record) {
      return respond({
        error: "يجب تسجيل الحضور أولاً"
      }, 400);
    }

    const isOffsiteRecord = record.attendance_type === "offsite";

    // تأكيد العمليات التي سبق حفظها قبل طلب GPS؛ يفيد عند انقطاع الشبكة بعد نجاح الحفظ.
    if (action === "break_start" && record.break_start) {
      return respond({ success: true, company_id: actor.companyId, message: "بداية الراحة مسجلة بالفعل", attendance_type: record.attendance_type || "office", already_recorded: true });
    }
    if (action === "break_end" && record.break_end) {
      return respond({ success: true, company_id: actor.companyId, message: "نهاية الراحة مسجلة بالفعل", attendance_type: record.attendance_type || "office", already_recorded: true });
    }
    if (action === "check_out" && record.check_out) {
      return respond({ success: true, company_id: actor.companyId, message: "الانصراف مسجل بالفعل اليوم", attendance_type: record.attendance_type || "office", already_recorded: true });
    }

    // الحضور المكتبي يظل خاضعًا لـ GPS.
    // سجل المأمورية لا يحتاج GPS في الاستراحة أو الانصراف.
    let location:
      | {
          valid: true;
          latitude: number;
          longitude: number;
          distance: number;
        }
      | null = null;

    if (!isOffsiteRecord) {
      const result = validateOfficeLocation(
        latitude,
        longitude,
        accuracy,
        settings
      );

      if (!result.valid) {
        return respond({
          error: result.error
        }, result.status);
      }

      location = result;
    }

    // ==========================================
    // بداية الاستراحة
    // ==========================================
    if (action === "break_start") {
      if (record.break_start) {
        return respond({
          success: true,
          company_id: actor.companyId,
          message: "بداية الراحة مسجلة بالفعل",
          attendance_type: record.attendance_type || "office",
          already_recorded: true,
        });
      }

      const { data, error } = await admin
        .from("attendance")
        .update({ break_start: now })
        .eq("id", record.id)
        .eq("company_id", actor.companyId)
        .is("break_start", null)
        .select("id")
        .maybeSingle();

      if (error || !data) {
        return respond({
          error: "تعذر تسجيل بداية الراحة"
        }, 409);
      }

      return respond({
        success: true,
        company_id: actor.companyId,
        message: "تم تسجيل بداية الراحة",
        attendance_type: record.attendance_type || "office",
      });
    }

    // ==========================================
    // نهاية الاستراحة
    // ==========================================
    if (action === "break_end") {
      if (!record.break_start) {
        return respond({
          error: "لم يتم تسجيل بداية الراحة"
        }, 400);
      }

      if (record.break_end) {
        return respond({
          success: true,
          company_id: actor.companyId,
          message: "نهاية الراحة مسجلة بالفعل",
          attendance_type: record.attendance_type || "office",
          already_recorded: true,
        });
      }

      const { data, error } = await admin
        .from("attendance")
        .update({ break_end: now })
        .eq("id", record.id)
        .eq("company_id", actor.companyId)
        .is("break_end", null)
        .select("id")
        .maybeSingle();

      if (error || !data) {
        return respond({
          error: "تعذر تسجيل نهاية الراحة"
        }, 409);
      }

      return respond({
        success: true,
        company_id: actor.companyId,
        message: "تم تسجيل نهاية الراحة",
        attendance_type: record.attendance_type || "office",
      });
    }

    // ==========================================
    // تسجيل الانصراف
    // ==========================================
    if (action === "check_out") {
      if (record.check_out) {
        return respond({
          success: true,
          company_id: actor.companyId,
          message: "الانصراف مسجل بالفعل اليوم",
          attendance_type: record.attendance_type || "office",
          already_recorded: true,
        });
      }
      if (record.break_start && !record.break_end) {
        return respond({
          error: "يجب تسجيل نهاية الراحة قبل الانصراف",
        }, 400);
      }

      const earlyMinutes = !unsupportedSchedule && minutes < timeMinutes(workEnd) - grace
        ? timeMinutes(workEnd) - grace - minutes
        : 0;
      const { data, error } = await admin
        .from("attendance")
        .update({
          check_out: now,
          check_out_lat: isOffsiteRecord ? null : location!.latitude,
          check_out_lon: isOffsiteRecord ? null : location!.longitude,
        })
        .eq("id", record.id)
        .eq("company_id", actor.companyId)
        .is("check_out", null)
        .select("id")
        .maybeSingle();

      if (error || !data) {
        return respond({
          error: "تعذر تسجيل الانصراف"
        }, 409);
      }

      await registerAttendanceDeduction(
        record.id,
        "early_check_out",
        earlyMinutes,
        "الانصراف قبل نهاية موعد العمل"
      );

      return respond({
        success: true,
        company_id: actor.companyId,
        message: "تم تسجيل الانصراف بنجاح",
        attendance_type: record.attendance_type || "office",
        ...(location
          ? { distance_meters: location.distance }
          : {}),
      });
    }

    return respond({
      error: "عملية غير معروفة"
    }, 400);

  } catch (error) {
    console.error(error);

    return respond({
      error: "حدث خطأ غير متوقع أثناء معالجة الطلب"
    }, 500);
  }
});
