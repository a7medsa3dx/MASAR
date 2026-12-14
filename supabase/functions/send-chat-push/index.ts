import { createClient } from "npm:@supabase/supabase-js@2";
import { readLimitedRequestBody } from "../_shared/read-limited-request-body.mjs";
import { resolveTenantActor } from "../_shared/tenant-auth.ts";
import webpush from "npm:web-push@3.6.7";

const cors = () => ({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
});
const VAPID_PUBLIC_KEY = "BPnDJivmT3RNUqM0s3n1v7hRc4Qi0qymeQA3eFCfBuPcnvH53aQ3bHPveviXJEmSMY1UU6B8rPNQFoRPZa0Cjro";

Deno.serve(async (req: Request) => {
  const h = { ...cors(), "Content-Type": "application/json" };
  const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: h });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors() });
  if (req.method !== "POST") return out({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default;
    if (!serviceKey) throw new Error("Missing Supabase server secret");
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return out({ error: "Unauthorized" }, 401);
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return out({ error: "Unauthorized" }, 401);

    const rawBody = await readLimitedRequestBody(req, 8192);
    if (rawBody === null) return out({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out({ error: "Invalid JSON body." }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return out({ error: "Invalid JSON body." }, 400); }
    const isTest = body.test === true;
    const messageId = String(body.message_id || "");
    if (!isTest && !/^[0-9a-f-]{36}$/i.test(messageId)) return out({ error: "Invalid message id" }, 400);

    let message: {
      id: string;
      company_id: string;
      employee_id: string;
      sender_id: string;
      body: string | null;
      attachment_name: string | null;
    } | null = null;

    if (!isTest) {
      const { data, error: messageError } = await admin
        .from("employee_chat_messages")
        .select("id,company_id,employee_id,sender_id,body,attachment_name")
        .eq("id", messageId)
        .maybeSingle();
      if (messageError || !data || data.sender_id !== user.id || !data.company_id) {
        return out({ error: "Message not found or sender mismatch" }, 403);
      }
      message = data;
    }

    const requestedCompanyId = isTest
      ? (typeof body.company_id === "string" ? body.company_id : null)
      : message!.company_id;
    const resolution = await resolveTenantActor(admin, user.id, requestedCompanyId);
    if (!resolution.ok) {
      const status = resolution.code === "COMPANY_SELECTION_REQUIRED" ? 409 : 403;
      return out({ code: resolution.code, error: "Active company membership is required" }, status);
    }
    const actor = resolution.actor;

    const { data: sender } = await admin
      .from("profiles")
      .select("id,active,full_name")
      .eq("id", user.id)
      .maybeSingle();
    if (!sender || !sender.active) return out({ error: "Inactive account" }, 403);

    let recipientId = "";
    let title = "";
    let preview = "";
    let tag = "";
    if (isTest) {
      recipientId = user.id;
      title = "TEAMHUB";
      preview = "✅ اختبار الإشعارات يعمل / Notifications work";
      tag = "el-test-" + Date.now();
    } else if (["owner", "admin", "manager"].includes(actor.role)) {
      const { data: recipientMembership, error: recipientError } = await admin
        .from("company_memberships")
        .select("user_id,role,status")
        .eq("company_id", actor.companyId)
        .eq("user_id", message!.employee_id)
        .eq("status", "active")
        .maybeSingle();
      if (recipientError || !recipientMembership || recipientMembership.role !== "member") {
        return out({ error: "Recipient is not an active employee in this company" }, 403);
      }
      recipientId = recipientMembership.user_id;
      title = "رسالة من الإدارة";
      preview = (message!.body || (message!.attachment_name ? "📎 " + message!.attachment_name : "لديك رسالة جديدة")).slice(0, 120);
      tag = "el-chat-" + message!.id;
    } else if (actor.role === "member") {
      if (message!.employee_id !== user.id) return out({ error: "Thread mismatch" }, 403);
      const { data: owners, error: ownersError } = await admin
        .from("company_memberships")
        .select("user_id,role")
        .eq("company_id", actor.companyId)
        .eq("status", "active")
        .in("role", ["owner", "admin"]);
      if (ownersError) return out({ error: "Unable to resolve company message recipient" }, 500);
      const recipient = (owners || []).find((item: { role: string }) => item.role === "owner") || owners?.[0];
      recipientId = recipient?.user_id || "";
      title = sender.full_name || "موظف";
      preview = (message!.body || (message!.attachment_name ? "📎 " + message!.attachment_name : "لديك رسالة جديدة")).slice(0, 120);
      tag = "el-chat-" + message!.id;
    } else {
      return out({ error: "Messaging is not enabled for this company role" }, 403);
    }
    if (!recipientId || (!isTest && recipientId === user.id)) return out({ sent: 0 });

    const recipientResolution = await resolveTenantActor(admin, recipientId, actor.companyId);
    if (!recipientResolution.ok) {
      return out({ sent: 0, reason: "recipient_not_active_in_company" });
    }

    const { data: preference } = await admin.from("employee_chat_preferences").select("push_enabled").eq("company_id", actor.companyId).eq("user_id", recipientId).maybeSingle();
    if (!preference?.push_enabled) return out({ sent: 0, reason: "push_disabled" });

    const { data: privateKey, error: secretError } = await admin.rpc("get_el_lithy_vapid_private_key");
    if (secretError || !privateKey) throw new Error("Push signing key is not available");
    webpush.setVapidDetails("mailto:admin@teamhub.app", VAPID_PUBLIC_KEY, privateKey);

    const { data: subscriptions, error: subscriptionsError } = await admin.from("employee_push_subscriptions").select("id,endpoint,p256dh,auth_secret").eq("company_id", actor.companyId).eq("user_id", recipientId);
    if (subscriptionsError) throw subscriptionsError;
    if (!subscriptions?.length) return out({ sent: 0, reason: "no_subscriptions" });

    let sent = 0;
    const stale: string[] = [];
    for (const sub of subscriptions) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_secret } },
          JSON.stringify({ title: title.slice(0, 42), body: preview, url: "/?open=chat", tag, kind: isTest ? "test" : "chat", timestamp: Date.now(), vibrate: [180, 90, 180], silent: false }),
          { TTL: 86400, urgency: "high" }
        );
        sent++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) stale.push(sub.id);
        else console.error("Web push delivery failed", status, String(error));
      }
    }
    if (stale.length) await admin.from("employee_push_subscriptions").delete().eq("company_id", actor.companyId).in("id", stale);
    return out({ sent, stale: stale.length });
  } catch (error) {
    console.error("send-chat-push", error);
    return out({ error: error instanceof Error ? error.message : "Push failed" }, 500);
  }
});
