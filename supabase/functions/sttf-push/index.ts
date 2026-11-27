// Edge Function: sttf-push — اشتراكات وإرسال إشعارات البرنامج الزمني للاتحاد السعودي لكرة الطاولة
// actions: vapid | subscribe | unsubscribe | test | cron
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const OFFSETS = new Set(["start", "1h", "1d", "1w"]);

async function getSetting(key: string): Promise<string | null> {
  const { data } = await SB.from("sttf_settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}

let vapidCache: { publicKey: string; privateKey: string } | null = null;
async function vapid() {
  if (vapidCache) return vapidCache;
  let pub = await getSetting("vapid_public"), priv = await getSetting("vapid_private");
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    // insert only if missing (another instance may have created them first)
    await SB.from("sttf_settings").upsert(
      [{ key: "vapid_public", value: k.publicKey }, { key: "vapid_private", value: k.privateKey }],
      { onConflict: "key", ignoreDuplicates: true },
    );
    pub = await getSetting("vapid_public");
    priv = await getSetting("vapid_private");
  }
  if (!pub || !priv) throw new Error("vapid keys unavailable");
  webpush.setVapidDetails("mailto:noreply@sttf-calendar.app", pub, priv);
  vapidCache = { publicKey: pub, privateKey: priv };
  return vapidCache;
}

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
function validSub(s: any): s is Sub {
  return s && typeof s.endpoint === "string" && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 1200 &&
    s.keys && typeof s.keys.p256dh === "string" && typeof s.keys.auth === "string" &&
    s.keys.p256dh.length < 300 && s.keys.auth.length < 100;
}

const fmt = new Intl.DateTimeFormat("ar-u-ca-gregory-nu-latn", { day: "numeric", month: "long", timeZone: "UTC" });
const fmtDate = (d: string) => fmt.format(new Date(d + "T00:00:00Z"));
const placeTxt = (p: string | null) => !p ? "" : (p.trim().toUpperCase() === "TBD" ? "المكان سيُعلن لاحقاً" : p);
function whenTxt(offset: string, time: string | null) {
  if (offset === "start") return time ? "يبدأ الآن" : "اليوم";
  if (offset === "1h") return "يبدأ بعد ساعة";
  if (offset === "1d") return "يبدأ غداً";
  return "يبدأ بعد أسبوع";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const action = body?.action;

  try {
    if (action === "vapid") {
      const k = await vapid();
      return json({ publicKey: k.publicKey });
    }

    if (action === "subscribe") {
      const s = body.subscription;
      if (!validSub(s)) return json({ error: "bad subscription" }, 400);
      const { error } = await SB.from("sttf_push_subs").upsert({
        endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, last_seen: new Date().toISOString(),
      });
      if (error) return json({ error: error.message }, 500);
      const alarms = Object.entries(body.alarms ?? {})
        .filter(([id, o]) => typeof id === "string" && id.length > 0 && id.length <= 80 && OFFSETS.has(String(o)))
        .slice(0, 500)
        .map(([event_id, offset_key]) => ({ endpoint: s.endpoint, event_id, offset_key: String(offset_key) }));
      await SB.from("sttf_alarms").delete().eq("endpoint", s.endpoint);
      if (alarms.length) {
        const { error: e2 } = await SB.from("sttf_alarms").insert(alarms);
        if (e2) return json({ error: e2.message }, 500);
      }
      return json({ ok: true, alarms: alarms.length });
    }

    if (action === "unsubscribe") {
      const ep = body?.endpoint;
      if (typeof ep !== "string") return json({ error: "bad endpoint" }, 400);
      await SB.from("sttf_push_subs").delete().eq("endpoint", ep);
      return json({ ok: true });
    }

    if (action === "test") {
      const s = body.subscription;
      if (!validSub(s)) return json({ error: "bad subscription" }, 400);
      const { data } = await SB.from("sttf_push_subs").select("endpoint").eq("endpoint", s.endpoint).maybeSingle();
      if (!data) return json({ error: "not registered" }, 404);
      await vapid();
      await webpush.sendNotification(s, JSON.stringify({
        title: "🔔 تنبيه تجريبي",
        body: "التنبيهات شغّالة وبتوصلك حتى والموقع مقفول.",
        tag: "sttf-test",
        url: "./",
      }), { TTL: 600 });
      return json({ ok: true });
    }

    if (action === "cron") {
      const secret = await getSetting("cron_secret");
      if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "forbidden" }, 403);
      await vapid();
      const { data, error } = await SB.rpc("sttf_due_alarms");
      if (error) return json({ error: error.message }, 500);
      let sent = 0, gone = 0, failed = 0;
      for (const r of (data ?? []) as any[]) {
        const payload = {
          title: r.title,
          body: `${whenTxt(r.offset_key, r.start_time)} — ${fmtDate(r.start_date)}${r.start_time ? " الساعة " + r.start_time : ""}${r.place ? " · " + placeTxt(r.place) : ""}`,
          tag: `sttf-${r.event_id}-${r.offset_key}`,
          url: "./?event=" + encodeURIComponent(r.event_id),
        };
        try {
          await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
            JSON.stringify(payload), { TTL: 60 * 60 * 12, urgency: "high" });
          sent++;
        } catch (e: any) {
          const code = e?.statusCode;
          if (code === 404 || code === 410) {
            await SB.from("sttf_push_subs").delete().eq("endpoint", r.endpoint);
            gone++;
            continue;
          }
          failed++;
        }
        await SB.from("sttf_sent").upsert({ endpoint: r.endpoint, event_id: r.event_id, fire_key: r.fire_key });
      }
      // تنظيف سجل الإرسال القديم
      await SB.from("sttf_sent").delete().lt("sent_at", new Date(Date.now() - 120 * 864e5).toISOString());
      return json({ ok: true, due: (data ?? []).length, sent, gone, failed });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 500);
  }
});
