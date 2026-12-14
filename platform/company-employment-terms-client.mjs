const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadCompanyEmploymentTerms({
  supabase,
  contextProvider,
  employeeId,
} = {}) {
  if (contextProvider?.enabled !== true || typeof contextProvider.getSnapshot !== "function") {
    throw new Error("Company employment terms are not enabled.");
  }
  const snapshot = contextProvider.getSnapshot();
  const gate = snapshot?.gate;
  if (
    gate?.allowed !== true ||
    !UUID.test(String(gate.companyId ?? "")) ||
    !UUID.test(String(employeeId ?? ""))
  ) {
    throw new Error("An active company context and valid employee are required.");
  }
  if (typeof supabase?.functions?.invoke !== "function") {
    throw new TypeError("A Supabase Functions client is required.");
  }

  const { data, error } = await supabase.functions.invoke("company-employment-terms", {
    body: { company_id: gate.companyId, employee_id: employeeId },
  });
  if (error || data?.success !== true || data.company_id !== gate.companyId) {
    const failure = new Error(data?.error || error?.message || "Unable to load company employment terms.");
    failure.code = data?.code || "COMPANY_EMPLOYMENT_TERMS_REJECTED";
    throw failure;
  }
  if (
    !Array.isArray(data.terms) ||
    !Array.isArray(data.acknowledgements) ||
    !Array.isArray(data.responses)
  ) {
    throw new Error("Invalid company employment terms response.");
  }
  return Object.freeze({
    companyId: gate.companyId,
    terms: data.terms,
    acknowledgements: data.acknowledgements,
    responses: data.responses,
  });
}


export async function mutateCompanyEmploymentTerms({
  supabase,
  contextProvider,
  employeeId,
  action,
  payload = {},
} = {}) {
  if (contextProvider?.enabled !== true || typeof contextProvider.getSnapshot !== "function") {
    throw new Error("Company employment terms are not enabled.");
  }
  const snapshot = contextProvider.getSnapshot();
  const gate = snapshot?.gate;
  if (!gate?.allowed || !UUID.test(String(gate.companyId ?? "")) || !UUID.test(String(employeeId ?? ""))) {
    throw new Error("An active company context and valid employee are required.");
  }
  if (!["save_draft", "publish_draft", "delete_draft", "prepare_signature_upload", "acknowledge", "respond"].includes(action)) {
    throw new TypeError("Unsupported employment terms mutation.");
  }
  if (typeof supabase?.functions?.invoke !== "function") {
    throw new TypeError("A Supabase Functions client is required.");
  }
  const { data, error } = await supabase.functions.invoke("company-employment-terms", {
    body: { ...payload, action, company_id: gate.companyId, employee_id: employeeId },
  });
  if (error || data?.success !== true || data.company_id !== gate.companyId) {
    const failure = new Error(data?.error || error?.message || "Unable to update company employment terms.");
    failure.code = data?.code || "COMPANY_EMPLOYMENT_TERMS_MUTATION_REJECTED";
    throw failure;
  }
  if (action === "delete_draft" && !data.deleted_id) {
    throw new Error("Invalid company employment terms delete response.");
  }
  if (["save_draft", "publish_draft"].includes(action) && (!data.terms || typeof data.terms !== "object")) {
    throw new Error("Invalid company employment terms mutation response.");
  }
  if (action === "prepare_signature_upload" &&
      (typeof data.signature_upload?.path !== "string" || typeof data.signature_upload?.token !== "string")) {
    throw new Error("Invalid company employment terms signature upload response.");
  }
  if (action === "acknowledge" && (!data.acknowledgement || typeof data.acknowledgement !== "object")) {
    throw new Error("Invalid company employment terms acknowledgement response.");
  }
  if (action === "respond" && (!data.response || typeof data.response !== "object")) {
    throw new Error("Invalid company employment terms response submission.");
  }
  return Object.freeze({
    companyId: gate.companyId,
    terms: data.terms ?? null,
    deletedId: data.deleted_id ?? null,
    acknowledgement: data.acknowledgement ?? null,
    response: data.response ?? null,
    signatureUpload: data.signature_upload ?? null,
  });
}
