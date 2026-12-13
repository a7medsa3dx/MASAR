const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/;
const STAMP = /^([1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)(?![\s\S])/;
const EVENTS = ["check_in","break_start","break_end","check_out","target_50","target_70","target_100"];
const CHOICES = Object.freeze({
  visual_style: ["success","bright","motivation","celebration","glass"],
  animation: ["fade","slide","zoom","pulse","confetti","bounce","fireworks","stars","hearts","balloons","sparkles","ribbons","bubbles"],
  message_size: ["large","xlarge","celebrate"],
  sound_type: ["soft","motivation","celebration"]
});
export function supportsCompanySmartMessageOption(field,value) {
  if (field === "event_key") return EVENTS.includes(value);
  return Object.hasOwn(CHOICES,field) && CHOICES[field].includes(value);
}
const SETTINGS = ["title","body","enabled","accent_color","sound_enabled",...Object.keys(CHOICES)];
const SCOPE = ["company_id","employee_id","event_key"];
const exact = (obj, keys) => !!obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj,key));
const isId = value => typeof value === "string" && UUID.test(value);
const isVersion = value => {
  const match = typeof value === "string" && STAMP.exec(value);
  return !!match && new Date(match[1]+"T00:00:00Z").toISOString().slice(0,10) === match[1];
};
const versionKey = value => {
  const [instant,fraction = ""] = value.replace(/(?:Z|\+00:00)$/,"").split(".");
  return instant+"."+fraction.padEnd(6,"0");
};
const textFits = (value,max) => typeof value === "string" && value.trim().length > 0 && [...value].length <= max;
const validSettings = value => exact(value, SETTINGS) && textFits(value.title,120) && textFits(value.body,1200) &&
  typeof value.enabled === "boolean" && typeof value.sound_enabled === "boolean" &&
  typeof value.accent_color === "string" && /^#[0-9a-f]{6}(?![\s\S])/i.test(value.accent_color) &&
  Object.entries(CHOICES).every(([key,values]) => values.includes(value[key]));
const result = (state, values) => Object.freeze({state,...values});

/**
 * The caller must invalidate on each company/session transition and departure
 * from the settings screen, even if the selected company eventually matches.
 * getSelection reads the visible employee/event and the matching current roster.
 * This adapter has no legacy fallback and never sends or deletes messages.
 */
export function createCompanySmartMessageSettingsClient({supabase, getProvider, getSelection, enabled = () => false}) {
  let revision = 0, review = null, saving = false;
  function invalidate() {
    ++revision;
    review = null;
    saving = false;
  }
  function scope() {
    if (enabled() !== true) return null;
    const provider = getProvider();
    const snapshot = provider?.enabled === true && provider.getSnapshot();
    const {employeeId, eventKey, inRoster} = getSelection() ?? {};
    const gate = snapshot?.gate;
    if (gate?.allowed !== true || gate.decision !== "open_dashboard" ||
        !["owner","admin"].includes(gate.role) || !isId(gate.companyId) ||
        !isId(snapshot.userId) || inRoster !== true || !isId(employeeId) || !EVENTS.includes(eventKey)) return null;
    return {provider, userId:snapshot.userId, role:gate.role, company_id:gate.companyId, employee_id:employeeId, event_key:eventKey};
  }
  function current(initial, ticket) {
    if (revision !== ticket) return false;
    const next = scope();
    return !!next && Object.keys(initial).every(key => initial[key] === next[key]);
  }
  async function invoke(initial, ticket, action, extras) {
    const body = {action,...Object.fromEntries(SCOPE.map(key => [key,initial[key]])),...extras};
    try {
      const {data: auth, error: authError} = await supabase.auth.getSession();
      if (!current(initial,ticket)) return result("stale");
      const token = auth?.session?.access_token;
      if (authError || auth?.session?.user?.id !== initial.userId || typeof token !== "string" ||
          !token || /[\s,]/.test(token)) return result("unavailable");
      const {data,error} = await supabase.functions.invoke("company-smart-message-settings", {
        body, headers:{Authorization:`Bearer ${token}`}
      });
      if (!current(initial,ticket)) return result("stale");
      if (error) return result(error.context?.status === 409 ? "review-required" :
        action === "save" ? "unconfirmed" : "unavailable");
      if (!exact(data,[...SCOPE,"id","updated_at",action === "save" ? "changed" : "settings"]) ||
          !SCOPE.every(key => data[key] === initial[key])) return result("unconfirmed");
      if (action === "read" && data.id === null && data.updated_at === null && data.settings === null) {
        return result("reviewed",{id:null,updatedAt:null,settings:null});
      }
      if (!isId(data.id) || !isVersion(data.updated_at)) return result("unconfirmed");
      if (action === "save") return typeof data.changed === "boolean" ?
        result("saved",{id:data.id,updatedAt:data.updated_at,changed:data.changed}) : result("unconfirmed");
      return validSettings(data.settings) ? result("reviewed",{id:data.id,updatedAt:data.updated_at,
        settings:Object.freeze({...data.settings})}) : result("unconfirmed");
    } catch {
      return result(!current(initial,ticket) ? "stale" : action === "save" ? "unconfirmed" : "unavailable");
    }
  }
  return Object.freeze({
    invalidate,
    async read() {
      if (saving) return result("busy");
      invalidate();
      const initial = scope(), ticket = revision;
      if (!initial) return result("unavailable");
      const response = await invoke(initial,ticket,"read");
      if (!current(initial,ticket)) return result("stale");
      if (response.state === "reviewed") review = {initial,ticket,response};
      return response;
    },
    canSave() {
      return !!review && !saving && current(review.initial,review.ticket);
    },
    async save(settings, confirmed) {
      if (saving) return result("busy");
      if (!review || !current(review.initial,review.ticket)) return result("review-required");
      if (confirmed !== true || !validSettings(settings)) return result("invalid");
      const {initial,response:before} = review;
      const ticket = ++revision;
      review = null;
      saving = true;
      const response = await invoke(initial,ticket,"save",{expected_updated_at:before.updatedAt,settings:{...settings},confirmed:true});
      if (revision === ticket) saving = false;
      if (!current(initial,ticket)) return result("stale");
      if (response.state === "saved" &&
          (before.id !== null ? response.id !== before.id || (response.changed === (versionKey(response.updatedAt) === versionKey(before.updatedAt))) : !response.changed)) {
        return result("unconfirmed");
      }
      return response;
    }
  });
}
