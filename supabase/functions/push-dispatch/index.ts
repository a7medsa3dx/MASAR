import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import webpush from "npm:web-push@3.6.7";

const VAPID_PUBLIC_KEY = "BPnDJivmT3RNUqM0s3n1v7hRc4Qi0qymeQA3eFCfBuPcnvH53aQ3bHPveviXJEmSMY1UU6B8rPNQFoRPZa0Cjro";
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default;
    if (!serviceKey) throw new Error("Missing server secret");
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const { data: secret } = await admin.rpc("get_teamhub_dispatch_secret");
    const given = req.headers.get("x-dispatch-secret") || "";
    if (typeof secret !== "string" || !constantTimeEqual(given, secret)) return json({ error: "Unauthorized" }, 401);

    const rawBody = await readLimitedRequestBody(req, 16384);
    if (rawBody === null) return json({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return json({ error: "Invalid JSON body." }, 400); }
    const { data: privateKey } = await admin.rpc("get_el_lithy_vapid_private_key");
    if (!privateKey) throw new Error("VAPID key unavailable");
    webpush.setVapidDetails("mailto:admin@teamhub.app", VAPID_PUBLIC_KEY, privateKey);

    async function pushTo(companyId: string, userId: string, payload: Record<string, unknown>, ttl: number) {
      const { data: membership, error: membershipError } = await admin
        .from("company_memberships")
        .select("user_id")
        .eq("company_id", companyId)
        .eq("user_id", userId)
        .eq("status", "active")
        .maybeSingle();
      if (membershipError || !membership) return -2;

      const { data: company, error: companyError } = await admin
        .from("companies")
        .select("status")
        .eq("id", companyId)
        .maybeSingle();
      if (companyError || company?.status !== "active") return -2;

      const { data: profile, error: profileError } = await admin
        .from("profiles")
        .select("account_status")
        .eq("id", userId)
        .maybeSingle();
      if (profileError || profile?.account_status !== "active") return -2;

      const { data: pref } = await admin.from("employee_chat_preferences").select("push_enabled").eq("company_id", companyId).eq("user_id", userId).maybeSingle();
      if (!pref?.push_enabled) return -1;
      const { data: subs } = await admin.from("employee_push_subscriptions").select("id,endpoint,p256dh,auth_secret").eq("company_id", companyId).eq("user_id", userId);
      let sent = 0; const stale: string[] = [];
      for (const sub of subs || []) {
        try {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_secret } }, JSON.stringify(payload), { TTL: ttl, urgency: "high" });
          sent++;
        } catch (e) {
          const st = (e as { statusCode?: number }).statusCode;
          if (st === 404 || st === 410) stale.push(sub.id); else console.error("push failed", st);
        }
      }
      if (stale.length) await admin.from("employee_push_subscriptions").delete().eq("company_id", companyId).in("id", stale);
      return sent;
    }

    // 1) single chat-notice push (e.g. reaction notice)
    if (body.message_id) {
      const { data: m } = await admin.from("employee_chat_messages").select("id,company_id,employee_id,body").eq("id", String(body.message_id)).maybeSingle();
      if (!m?.company_id) return json({ sent: 0 });
      const sent = await pushTo(m.company_id, m.employee_id, { title: "TEAMHUB", body: String(m.body || "").slice(0, 120), url: "/?open=chat", tag: "el-chat-" + m.id, kind: "chat" }, 86400);
      return json({ sent });
    }

    // 2) due task reminders: claim rows first so they fire exactly once
    const nowIso = new Date().toISOString();
    const { data: due } = await admin.from("employee_daily_notes").select("id,company_id,employee_id,title,body").eq("kind", "task").eq("is_completed", false).is("reminder_sent_at", null).not("due_at", "is", null).lte("due_at", nowIso).limit(100);
    let total = 0, completed = 0;
    for (const task of due || []) {
      const text = (task.title || task.body || "").slice(0, 110);
      const sent = task.company_id ? await pushTo(task.company_id, task.employee_id, { title: "⏰ تذكير بمهمة", body: text, url: "/?open=notes", tag: "el-task-" + task.id, kind: "task", timestamp: Date.now(), vibrate: [180, 90, 180], silent: false }, 3600) : -2;
      if (sent > 0 || sent === -1) {
        const { data: marked, error: markError } = await admin.from("employee_daily_notes").update({ reminder_sent_at: new Date().toISOString() }).eq("id", task.id).eq("company_id", task.company_id).eq("employee_id", task.employee_id).is("reminder_sent_at", null).select("id").maybeSingle();
        if (!markError && marked) completed++;
      }
      if (sent > 0) total += sent;
    }
    return json({ due: due?.length || 0, completed, sent: total });
  } catch (e) {
    console.error("push-dispatch", e);
    return json({ error: e instanceof Error ? e.message : "failed" }, 500);
  }
});
