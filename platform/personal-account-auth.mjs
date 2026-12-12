import {normalizeGlobalUsername} from "./tenant-core.mjs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[a-z0-9_-]{1,1024}$/i;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const TOKEN = /^[a-f0-9]{64}$/i;
const ROLES = new Set(["admin", "manager", "team_leader", "member"]);

export function createPersonalAccountClient(createClient, backendUrl, publishableKey) {
  return createClient(backendUrl, publishableKey, {auth: {
    flowType: "pkce",
    storageKey: "teamhub-personal-auth-" + new URL(backendUrl).host,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  }});
}

/** Read a callback only on its own route, with no fallback to raw session tokens. */
export function consumePersonalAccountLink(windowRef) {
  const url = new URL(windowRef.location.href);
  const callback = /^\/personal\/confirm\/?$/.test(url.pathname);
  const codes = url.searchParams.getAll("code");
  try {
    if (url.search || url.hash) windowRef.history.replaceState(windowRef.history.state, "", "/personal");
  } catch {
    return {code: null, invalidConfirmation: callback};
  }
  const code = callback && codes.length === 1 && !url.searchParams.has("error") &&
    !url.searchParams.has("error_code") && !url.hash && CODE.test(codes[0]) ? codes[0] : null;
  return {
    code,
    invalidConfirmation: callback && !code,
  };
}

export function parsePersonalCompanyInvite(input, origin) {
  if (typeof input !== "string" || input.length > 2048) return null;
  try {
    const url = new URL(input.trim());
    const values = url.searchParams.getAll("token");
    if (url.origin !== origin || url.username || url.password || !/^\/invite\/?$/.test(url.pathname) ||
      url.hash || values.length !== 1 || !TOKEN.test(values[0])) return null;
    return values[0].toLowerCase();
  } catch {
    return null;
  }
}

export async function registerPersonalAccount({supabase, email, username, password, emailRedirectTo}) {
  const address = String(email ?? "").trim().toLowerCase();
  let name;
  try { name = normalizeGlobalUsername(username); } catch { return "invalid"; }
  if (address.length > 320 || !EMAIL.test(address) ||
    typeof password !== "string" || password.length < 8 || password.length > 128 || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) return "invalid";
  const existing = await supabase.auth.getSession();
  if (existing.error || existing.data?.session) return "failed";
  const {data, error} = await supabase.auth.signUp({
    email: address, password, options: {data: {teamhub_personal_signup: true, username: name}, emailRedirectTo},
  });
  if (error) return "failed";
  if (data?.session) {
    // A deployment with automatic sessions must never pass this confirmation flow.
    const current = await supabase.auth.getSession();
    if (current.data?.session?.user?.id === data.session.user?.id) await supabase.auth.signOut({scope: "local"});
    return "failed";
  }
  return "check_email";
}

export async function confirmPersonalAccount({supabase, code}) {
  if (typeof code !== "string" || !CODE.test(code)) return null;
  const existing = await supabase.auth.getSession();
  if (existing.error || existing.data?.session) return null;
  const {data, error} = await supabase.auth.exchangeCodeForSession(code);
  return !error && UUID.test(data?.session?.user?.id ?? "") && data.session.access_token ? data.session.user.id : null;
}

/** Continue through the existing invitation endpoint using the verified personal account. */
export async function acceptPersonalCompanyInvite({supabase, userId, token, isCurrent}) {
  if (!UUID.test(userId ?? "") || !TOKEN.test(token ?? "") || !isCurrent()) return null;
  async function session() {
    if (!isCurrent()) return null;
    const {data, error} = await supabase.auth.getSession();
    const current = data?.session;
    return isCurrent() && !error && current?.user?.id === userId && current.user.is_anonymous !== true &&
      typeof current.access_token === "string" && current.access_token ? current : null;
  }
  const signed = await session();
  if (!signed || !isCurrent()) return null;
  const {data, error} = await supabase.functions.invoke("company-invitations", {
    headers: {Authorization: "Bearer " + signed.access_token},
    body: {action: "accept", token: token.toLowerCase()},
  });
  if (!isCurrent() || !await session() || !isCurrent()) return null;
  const membership = data?.membership;
  if (error || data?.success !== true || membership?.status !== "accepted" ||
    !UUID.test(membership.company_id ?? "") || !ROLES.has(membership.role) ||
    (membership.team_id !== null && !UUID.test(membership.team_id ?? ""))) return null;
  return {companyId: membership.company_id, role: membership.role};
}
