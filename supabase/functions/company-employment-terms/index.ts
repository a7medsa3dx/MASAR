import { createClient } from "npm:@supabase/supabase-js@2";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import {
  resolveActiveCompanyTeamIds,
  resolveTenantActor,
  requireTenantRole,
} from "../_shared/tenant-auth.ts";
import { readOwnPublishedEmploymentSummary } from "./own-summary.mjs";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://teamhub-pro.pages.dev",
  "https://el-lithy-group.pages.dev",
]);
const stagingOrigin = allowStagingPreviewOrigin(name => Deno.env.get(name));
if (stagingOrigin) ALLOWED_ORIGINS.add(stagingOrigin);

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

  try {
    if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (Deno.env.get("TENANT_EMPLOYMENT_TERMS_ENABLED") !== "true") {
      return respond({ code: "EMPLOYMENT_TERMS_NOT_ENABLED", error: "Tenant employment terms are not enabled yet." }, 403);
    }

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) {
      return respond({ code: "AUTH_REQUIRED", error: "Sign in is required." }, 401);
    }

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) return respond({ code: "REQUEST_TOO_LARGE", error: "Request body exceeds the allowed size." }, 413);

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return respond({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }

    const action = typeof body.action === "string" ? body.action : "read";
    if (!["read", "read_own_published_summary", "save_draft", "publish_draft", "delete_draft", "prepare_signature_upload", "acknowledge", "respond"].includes(action)) return respond({ code: "INVALID_ACTION", error: "Unsupported employment terms action." }, 400);
    const employeeId = body.employee_id;
    if (typeof employeeId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId)) {
      return respond({ code: "INVALID_EMPLOYEE", error: "A valid employee is required." }, 400);
    }
    const requestedCompanyId = body.company_id;
    if (requestedCompanyId !== undefined && (typeof requestedCompanyId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedCompanyId))) {
      return respond({ code: "COMPANY_ACCESS_DENIED", error: "Invalid company selection." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("company-employment-terms missing environment variables");
      return respond({ error: "Service configuration error." }, 500);
    }

    const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !authData.user) return respond({ code: "AUTH_REQUIRED", error: "Session is invalid." }, 401);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const resolution = await resolveTenantActor(
      admin,
      authData.user.id,
      typeof requestedCompanyId === "string" ? requestedCompanyId : null,
    );
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : resolution.code === "AUTH_REQUIRED" ? 401 : 403;
      return respond({ code: resolution.code, error: "An active company membership is required." }, status);
    }

    const actor = resolution.actor;
    if (action === "read_own_published_summary") {
      if (authData.user.is_anonymous === true ||
          Object.keys(body).some(key => !["action", "company_id", "employee_id"].includes(key))) {
        return respond({ code: "EMPLOYMENT_SUMMARY_ACCESS_DENIED" }, 403);
      }
      const summary = await readOwnPublishedEmploymentSummary({
        admin, actor, requestedCompanyId, employeeId,
        stillAuthorized: async () => {
          const latest = await resolveTenantActor(admin, actor.userId, actor.companyId);
          return latest.ok && latest.actor.role === "member" &&
            latest.actor.userId === actor.userId && latest.actor.companyId === actor.companyId;
        },
      });
      return respond(summary.body, summary.status);
    }
    const selfRead = actor.userId === employeeId;
    const targetResult = await admin.from("company_memberships")
      .select("user_id, company_id, role, status")
      .eq("company_id", actor.companyId)
      .eq("user_id", employeeId)
      .eq("status", "active")
      .maybeSingle();
    if (targetResult.error) {
      console.error("company-employment-terms target membership lookup failed");
      return respond({ error: "Unable to verify employee access." }, 500);
    }
    const target = targetResult.data;
    if (!target || (!selfRead && target.role !== "member")) return respond({ code: "EMPLOYEE_ACCESS_DENIED", error: "Employee is not an active member of this company." }, 403);

    let authorized = selfRead;
    let canManage = requireTenantRole(actor, ["owner", "admin", "manager"]);
    if (!authorized && canManage) authorized = true;
    if (!authorized && actor.role === "team_leader") {
      const [actorTeams, targetTeams] = await Promise.all([
        resolveActiveCompanyTeamIds(admin, actor.companyId, actor.userId),
        resolveActiveCompanyTeamIds(admin, actor.companyId, employeeId),
      ]);
      const targetSet = new Set(targetTeams);
      authorized = actorTeams.some((teamId) => targetSet.has(teamId));
      canManage = authorized;
    }
    if (!authorized) return respond({ code: "EMPLOYEE_ACCESS_DENIED", error: "You cannot view this employee's employment terms." }, 403);

    if (action === "prepare_signature_upload" || action === "acknowledge" || action === "respond") {
      if (!selfRead || actor.userId !== employeeId) {
        return respond({ code: "EMPLOYMENT_TERMS_SELF_ACTION_ONLY", error: "Only the employee can submit their own acknowledgement or response." }, 403);
      }
      const termsId = body.terms_id;
      if (typeof termsId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(termsId)) {
        return respond({ code: "INVALID_TERMS_ID", error: "A valid published agreement is required." }, 400);
      }
      const { data: publishedTerms, error: publishedTermsError } = await admin.from("employee_employment_terms")
        .select("id").eq("id", termsId).eq("company_id", actor.companyId)
        .eq("employee_id", employeeId).eq("status", "published").maybeSingle();
      if (publishedTermsError || !publishedTerms) {
        return respond({ code: "PUBLISHED_TERMS_NOT_FOUND", error: "The published agreement is not available for this employee." }, 404);
      }

      const [existingAckResult, existingResponseResult] = await Promise.all([
        admin.from("employee_employment_acknowledgements").select("id")
          .eq("company_id", actor.companyId).eq("terms_id", termsId).eq("employee_id", employeeId).maybeSingle(),
        admin.from("employee_employment_responses").select("id")
          .eq("company_id", actor.companyId).eq("terms_id", termsId).eq("employee_id", employeeId).maybeSingle(),
      ]);
      if (existingAckResult.error || existingResponseResult.error) {
        return respond({ error: "Unable to verify the current agreement response." }, 500);
      }
      if (existingAckResult.data || existingResponseResult.data) {
        return respond({ code: "EMPLOYMENT_TERMS_ALREADY_RESPONDED", error: "A response or acknowledgement has already been recorded for this agreement." }, 409);
      }

      if (action === "prepare_signature_upload") {
        const signaturePath = employeeId + "/" + termsId + "/" + crypto.randomUUID() + ".png";
        const { data: upload, error: uploadError } = await admin.storage
          .from("employee-signatures").createSignedUploadUrl(signaturePath, { upsert: false });
        if (uploadError || !upload?.token || !upload.path) {
          console.error("company-employment-terms signature upload URL creation failed");
          return respond({ code: "SIGNATURE_UPLOAD_PREPARATION_FAILED", error: "Unable to prepare a secure signature upload." }, 500);
        }
        return respond({
          success: true, company_id: actor.companyId,
          signature_upload: { path: upload.path, token: upload.token },
        });
      }

      if (action === "respond") {
        const responseType = body.response_type;
        const responseNote = body.response_note;
        if ((responseType !== "objection" && responseType !== "rejected") ||
            typeof responseNote !== "string" || !responseNote.trim() || responseNote.length > 2000) {
          return respond({ code: "INVALID_EMPLOYMENT_RESPONSE", error: "Choose objection or rejection and provide a note up to 2,000 characters." }, 400);
        }
        const { data: responseAction, error: responseInsertError } = await admin.rpc("record_company_employment_terms_employee_action", {
          p_company_id: actor.companyId,
          p_employee_id: employeeId,
          p_terms_id: termsId,
          p_actor_id: actor.userId,
          p_action: "respond",
          p_response_type: responseType,
          p_response_note: responseNote.trim(),
        });
        const savedResponse = responseAction?.record;
        if (responseInsertError || !savedResponse || responseAction?.action !== "respond") {
          console.error("company-employment-terms employee response RPC failed");
          return respond({ code: "EMPLOYMENT_RESPONSE_SAVE_FAILED", error: "Unable to save your response. It may already have been submitted." }, 409);
        }
        return respond({ success: true, company_id: actor.companyId, response: savedResponse });
      }

      const signerName = body.signer_name;
      const signaturePath = body.signature_path;
      if (typeof signerName !== "string" || !signerName.trim() || signerName.length > 150 ||
          typeof signaturePath !== "string" ||
          !new RegExp("^" + employeeId + "/" + termsId + "/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.png$", "i").test(signaturePath)) {
        return respond({ code: "INVALID_EMPLOYMENT_ACKNOWLEDGEMENT", error: "The signer name or signature file is invalid." }, 400);
      }
      const { data: employeeProfile, error: employeeProfileError } = await admin.from("profiles")
        .select("full_name").eq("id", employeeId).maybeSingle();
      if (employeeProfileError || !employeeProfile || employeeProfile.full_name !== signerName.trim()) {
        return respond({ code: "SIGNER_NAME_MISMATCH", error: "The signer name must match the employee profile." }, 403);
      }
      const pathParts = signaturePath.split("/");
      const fileName = pathParts.pop();
      const folder = pathParts.join("/");
      if (!fileName) return respond({ code: "INVALID_SIGNATURE_PATH", error: "The signature file name is invalid." }, 400);
      const { data: uploadedFiles, error: storageListError } = await admin.storage
        .from("employee-signatures").list(folder, { search: fileName });
      if (storageListError || !Array.isArray(uploadedFiles) || !uploadedFiles.some((file) => file.name === fileName)) {
        return respond({ code: "SIGNATURE_UPLOAD_NOT_FOUND", error: "Upload the signature image before submitting acceptance." }, 400);
      }
      const { data: acknowledgementAction, error: acknowledgementError } = await admin.rpc("record_company_employment_terms_employee_action", {
        p_company_id: actor.companyId,
        p_employee_id: employeeId,
        p_terms_id: termsId,
        p_actor_id: actor.userId,
        p_action: "acknowledge",
        p_signer_name: signerName.trim(),
        p_signature_path: signaturePath,
      });
      const acknowledgement = acknowledgementAction?.record;
      if (acknowledgementError || !acknowledgement || acknowledgementAction?.action !== "acknowledge") {
        console.error("company-employment-terms acknowledgement RPC failed");
        return respond({ code: "EMPLOYMENT_ACKNOWLEDGEMENT_SAVE_FAILED", error: "Unable to save the acknowledgement." }, 409);
      }
      return respond({ success: true, company_id: actor.companyId, acknowledgement });
    }

    if (action !== "read" && !canManage) {
      return respond({ code: "EMPLOYMENT_TERMS_MANAGE_DENIED", error: "You cannot manage this employee's employment terms." }, 403);
    }

    if (action === "save_draft") {
      const numberFields = ["monthly_salary", "tier1_min_target_percent", "tier1_total_sales_rate", "tier2_min_target_percent", "tier2_triple_zero_rate", "tier2_plus_rate", "break_minutes"];
      for (const field of numberFields) {
        const value = body[field];
        const percentageField = field === "tier1_min_target_percent" || field === "tier2_min_target_percent";
        if (value !== null && value !== undefined && (
          typeof value !== "number" || !Number.isFinite(value) || value < 0 ||
          (percentageField && value > 100) ||
          (field === "break_minutes" && !Number.isInteger(value))
        )) {
          return respond({ code: "INVALID_EMPLOYMENT_TERMS", error: "Invalid " + field + " value." }, 400);
        }
      }
      for (const field of ["job_title", "work_start", "work_end", "weekly_day_off", "effective_from", "additional_terms"]) {
        const value = body[field];
        if (value !== null && value !== undefined && typeof value !== "string") {
          return respond({ code: "INVALID_EMPLOYMENT_TERMS", error: "Invalid " + field + " value." }, 400);
        }
      }
      if (typeof body.additional_terms === "string" && body.additional_terms.length > 4000) {
        return respond({ code: "INVALID_EMPLOYMENT_TERMS", error: "Additional terms are too long." }, 400);
      }
      if (typeof body.weekly_day_off === "string" && body.weekly_day_off.length > 80) {
        return respond({ code: "INVALID_EMPLOYMENT_TERMS", error: "Weekly day off value is too long." }, 400);
      }
      for (const field of ["work_start", "work_end"]) {
        const value = body[field];
        if (value !== null && value !== undefined && (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value))) {
          return respond({ code: "INVALID_EMPLOYMENT_TERMS", error: "Invalid " + field + " time." }, 400);
        }
      }
      if (body.effective_from !== null && body.effective_from !== undefined &&
          (typeof body.effective_from !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.effective_from))) {
        return respond({ code: "INVALID_EMPLOYMENT_TERMS", error: "Invalid effective date." }, 400);
      }
      const { data: profile, error: profileError } = await admin.from("profiles")
        .select("job_title").eq("id", employeeId).maybeSingle();
      if (profileError || !profile) {
        console.error("company-employment-terms profile lookup failed");
        return respond({ error: "Unable to load employee job title." }, 500);
      }
      const { data: companyIdentity, error: companyError } = await admin.from("companies")
        .select("slug").eq("id", actor.companyId).eq("status", "active").maybeSingle();
      if (companyError || typeof companyIdentity?.slug !== "string" || !companyIdentity.slug.trim()) {
        return respond({ code: "EMPLOYMENT_COMPANY_UNAVAILABLE", error: "Unable to verify the agreement company." }, 403);
      }
      const legacyContract = companyIdentity.slug === "el-lithy-group";
      const payload = {
        job_title: profile.job_title ?? null,
        monthly_salary: body.monthly_salary ?? null,
        tier1_min_target_percent: legacyContract ? (body.tier1_min_target_percent ?? 70) : null,
        tier1_total_sales_rate: legacyContract ? (body.tier1_total_sales_rate ?? 0.5) : null,
        tier2_min_target_percent: legacyContract ? (body.tier2_min_target_percent ?? 100) : null,
        tier2_triple_zero_rate: legacyContract ? (body.tier2_triple_zero_rate ?? 0.5) : null,
        tier2_plus_rate: legacyContract ? (body.tier2_plus_rate ?? 1) : null,
        work_start: body.work_start ?? null,
        work_end: body.work_end ?? null,
        break_minutes: body.break_minutes ?? (legacyContract ? 60 : null),
        weekly_day_off: body.weekly_day_off ?? null,
        effective_from: body.effective_from ?? null,
        additional_terms: body.additional_terms ?? null,
      };
      const { data: saved, error: saveError } = await admin.rpc("save_company_employment_terms_draft", {
        p_company_id: actor.companyId,
        p_employee_id: employeeId,
        p_actor_id: actor.userId,
        p_payload: payload,
      });
      if (saveError || !saved || typeof saved !== "object") {
        console.error("company-employment-terms atomic draft save failed");
        return respond({ code: "EMPLOYMENT_TERMS_SAVE_FAILED", error: "Unable to save the draft. Verify the Staging RPC migration is installed." }, 409);
      }
      return respond({ success: true, company_id: actor.companyId, terms: saved });
    }

    if (action === "publish_draft" || action === "delete_draft") {
      const { data: latest, error: latestError } = await admin.from("employee_employment_terms")
        .select("id, version_number, status")
        .eq("company_id", actor.companyId).eq("employee_id", employeeId)
        .order("version_number", { ascending: false }).limit(1).maybeSingle();
      if (latestError) {
        console.error("company-employment-terms latest draft lookup failed");
        return respond({ error: "Unable to locate the latest draft." }, 500);
      }
      if (!latest || latest.status !== "draft") {
        return respond({ code: "EMPLOYMENT_DRAFT_NOT_FOUND", error: "There is no latest draft to change." }, 409);
      }
      if (action === "publish_draft") {
        const { data: published, error: publishError } = await admin.from("employee_employment_terms")
          .update({ status: "published" })
          .eq("id", latest.id).eq("company_id", actor.companyId)
          .eq("employee_id", employeeId).eq("status", "draft")
          .select("*").maybeSingle();
        if (publishError || !published) {
          console.error("company-employment-terms draft publish failed");
          return respond({ code: "EMPLOYMENT_DRAFT_CONFLICT", error: "The draft changed before publishing. Reload and retry." }, 409);
        }
        return respond({ success: true, company_id: actor.companyId, terms: published });
      }
      const { data: deleted, error: deleteError } = await admin.from("employee_employment_terms")
        .delete().eq("id", latest.id).eq("company_id", actor.companyId)
        .eq("employee_id", employeeId).eq("status", "draft")
        .select("id").maybeSingle();
      if (deleteError || !deleted) {
        console.error("company-employment-terms draft deletion failed");
        return respond({ code: "EMPLOYMENT_DRAFT_CONFLICT", error: "The draft changed before deletion. Reload and retry." }, 409);
      }
      return respond({ success: true, company_id: actor.companyId, deleted_id: deleted.id });
    }

    const termsResult = await admin.from("employee_employment_terms")
      .select("*")
      .eq("company_id", actor.companyId)
      .eq("employee_id", employeeId)
      .order("version_number", { ascending: false });
    if (termsResult.error) {
      console.error("company-employment-terms terms lookup failed");
      return respond({ error: "Unable to load employment terms." }, 500);
    }
    const terms = Array.isArray(termsResult.data) ? termsResult.data : [];
    const termIds = terms.map((item: { id?: unknown }) => item.id).filter((id: unknown): id is string => typeof id === "string");

    if (termIds.length === 0) return respond({ success: true, company_id: actor.companyId, terms: [], acknowledgements: [], responses: [] });

    const [ackResult, responseResult] = await Promise.all([
      admin.from("employee_employment_acknowledgements").select("*")
        .eq("company_id", actor.companyId).eq("employee_id", employeeId).in("terms_id", termIds),
      admin.from("employee_employment_responses").select("*")
        .eq("company_id", actor.companyId).eq("employee_id", employeeId).in("terms_id", termIds),
    ]);
    if (ackResult.error || responseResult.error) {
      console.error("company-employment-terms acknowledgement/response lookup failed");
      return respond({ error: "Unable to load employment responses." }, 500);
    }

    const acknowledgements = await Promise.all((Array.isArray(ackResult.data) ? ackResult.data : []).map(async (ack: Record<string, unknown>) => {
      const { signature_path, ...safeAcknowledgement } = ack;
      if (typeof signature_path !== "string" || !signature_path) {
        return { ...safeAcknowledgement, signature_url: null };
      }
      const { data: signedFile, error: signedError } = await admin.storage
        .from("employee-signatures")
        .createSignedUrl(signature_path, 300);
      if (signedError || !signedFile?.signedUrl) {
        console.error("company-employment-terms signature URL creation failed");
        throw new Error("Unable to create authorized signature link");
      }
      return { ...safeAcknowledgement, signature_url: signedFile.signedUrl };
    }));

    return respond({
      success: true,
      company_id: actor.companyId,
      terms,
      acknowledgements,
      responses: Array.isArray(responseResult.data) ? responseResult.data : [],
    });
  } catch (error) {
    console.error("company-employment-terms error", error);
    return respond({ error: "Unexpected server error." }, 500);
  }
});
