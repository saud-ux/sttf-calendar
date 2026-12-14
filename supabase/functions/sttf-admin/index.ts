// Edge Function: sttf-admin — كتابة/تعديل/حذف المواعيد (للمشرف فقط عبر مفتاح الإدارة)
import { createClient } from "npm:@supabase/supabase-js@2";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// الأنواع الافتراضية (تتغير من «إعدادات الموقع» في جدول sttf_site)
let TYPES = new Set(["أولاد", "بنات", "فردي", "ثانيا", "صعود", "كأس"]);
let PARA_TYPES = new Set(["فرق", "فردي", "زوجي"]);
const CATS = new Set(["sport", "para", "asia", "study", "holiday", "mine"]);
const HEX = /^#[0-9A-Fa-f]{6}$/;
const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : "");

/* إعدادات الموقع: الأنواع والفئات والمدن — نتحقق منها قبل الحفظ */
function cleanConfig(c: any) {
  if (!c || typeof c !== "object") return null;
  const out: any = {};
  if (c.types && typeof c.types === "object") {
    out.types = {};
    for (const cat of ["sport", "para"]) {
      const arr = Array.isArray(c.types[cat]) ? c.types[cat] : null; if (!arr) continue;
      const seen = new Set<string>(); const list: any[] = [];
      for (const t of arr.slice(0, 24)) {
        const key = str(t?.key, 30); if (!key || seen.has(key)) continue; seen.add(key);
        const bg = HEX.test(t?.bg) ? t.bg : "#868E96";
        list.push({ key, label: str(t?.label, 60) || key, bg, fg: HEX.test(t?.fg) ? t.fg : "#FFFFFF" });
      }
      out.types[cat] = list;
    }
  }
  if (c.cats && typeof c.cats === "object") {
    out.cats = {};
    for (const k of CATS) {
      const v = c.cats[k]; if (!v || typeof v !== "object") continue;
      const o: any = {}; const l = str(v.label, 60), sh = str(v.short, 30);
      if (l) o.label = l; if (sh) o.short = sh; if (HEX.test(v.color)) o.color = v.color;
      if (Object.keys(o).length) out.cats[k] = o;
    }
  }
  if (Array.isArray(c.cities)) {
    const seen = new Set<string>();
    out.cities = c.cities.slice(0, 40).map((x: any) => ({ key: str(x?.key, 30), label: str(x?.label, 40), match: str(x?.match, 200) }))
      .filter((x: any) => x.key && !["all", "tbd", "other"].includes(x.key) && !seen.has(x.key) && seen.add(x.key))
      .map((x: any) => ({ key: x.key, label: x.label || x.key, match: x.match || x.key }));
  }
  return out;
}
async function loadTypes() {
  const { data } = await SB.from("sttf_site").select("value").eq("key", "config").maybeSingle();
  const t = data?.value?.types;
  if (t && Array.isArray(t.sport)) TYPES = new Set(t.sport.map((x: any) => x.key));
  if (t && Array.isArray(t.para)) PARA_TYPES = new Set(t.para.map((x: any) => x.key));
}
const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : null);

function clean(e: any) {
  if (!e || typeof e.id !== "string" || e.id.length < 1 || e.id.length > 80) return null;
  if (typeof e.title !== "string" || !e.title.trim()) return null;
  if (!isDate(e.start_date) || !isDate(e.end_date)) return null;
  if (e.end_date < e.start_date) e.end_date = e.start_date;
  return {
    id: e.id,
    title: e.title.slice(0, 200),
    start_date: e.start_date,
    end_date: e.end_date,
    start_time: (typeof e.start_time === "string" && /^[0-2]\d:[0-5]\d$/.test(e.start_time)) ? e.start_time : null,
    place: clip(e.place, 200),
    notes: clip(e.notes, 2000),
    cat: CATS.has(e.cat) ? e.cat : "mine",
    type: (e.cat === "para" ? PARA_TYPES : TYPES).has(e.type) ? e.type : null,
    color: (typeof e.color === "string" && /^#[0-9A-Fa-f]{6}$/.test(e.color)) ? e.color : null,
    approx: !!e.approx,
    days: (Number.isInteger(e.days) && e.days >= 0 && e.days <= 400) ? e.days : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const { data: setting } = await SB.from("sttf_settings").select("value").eq("key", "admin_key").maybeSingle();
  const adminKey = setting?.value ?? "";
  const provided = req.headers.get("x-admin-key") ?? body?.key ?? "";
  if (!adminKey || provided !== adminKey) return json({ error: "غير مصرّح" }, 403);

  const action = body?.action;
  try {
    await loadTypes();
    // إعدادات الموقع: تحفظ الإعدادات كاملة، وتنقل المواعيد للنوع الجديد لو تغيّر اسمه أو انحذف
    if (action === "config") {
      const cfg = cleanConfig(body?.config);
      if (!cfg) return json({ error: "إعدادات غير صالحة" }, 400);
      const { error } = await SB.from("sttf_site").upsert({ key: "config", value: cfg, updated_at: new Date().toISOString() });
      if (error) return json({ error: error.message }, 500);
      let moved = 0;
      for (const r of (Array.isArray(body?.renames) ? body.renames : []).slice(0, 40)) {
        const cat = r?.cat === "para" ? "para" : r?.cat === "sport" ? "sport" : null;
        const from = str(r?.from, 30), to = r?.to == null ? null : str(r?.to, 30) || null;
        if (!cat || !from || from === to) continue;
        const { data, error: ue } = await SB.from("sttf_events").update({ type: to }).eq("cat", cat).eq("type", from).select("id");
        if (ue) return json({ error: ue.message }, 500);
        moved += (data ?? []).length;
      }
      return json({ ok: true, config: cfg, moved });
    }
    if (action === "save") {
      const rows = (Array.isArray(body.events) ? body.events : [body.event]).map(clean).filter(Boolean);
      if (!rows.length) return json({ error: "لا توجد مواعيد صالحة" }, 400);
      if (rows.length > 500) return json({ error: "عدد كبير جداً" }, 400);
      const { error } = await SB.from("sttf_events").upsert(rows);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, saved: rows.length });
    }
    if (action === "delete") {
      const id = body?.id;
      if (typeof id !== "string" || !id) return json({ error: "معرّف غير صالح" }, 400);
      const { error } = await SB.from("sttf_events").delete().eq("id", id);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }
    // سجل التعديلات: آخر التغييرات (الأحدث أولاً)
    if (action === "log") {
      const limit = Math.min(Math.max(Number(body?.limit) || 100, 1), 300);
      const { data, error } = await SB.from("sttf_events_log").select("id,at,action,event_id,old_row,new_row")
        .order("id", { ascending: false }).limit(limit);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, log: data ?? [] });
    }
    // استرجاع: يرجّع الموعد مثل ما كان قبل هذا التغيير (والاسترجاع نفسه ينحفظ في السجل)
    if (action === "restore") {
      const id = Number(body?.log_id);
      if (!Number.isInteger(id) || id < 1) return json({ error: "معرّف غير صالح" }, 400);
      const { data: e, error } = await SB.from("sttf_events_log").select("action,event_id,old_row").eq("id", id).maybeSingle();
      if (error || !e) return json({ error: "التغيير غير موجود" }, 404);
      if (e.action === "insert") {
        const { error: de } = await SB.from("sttf_events").delete().eq("id", e.event_id);
        if (de) return json({ error: de.message }, 500);
        return json({ ok: true, restored: "deleted", id: e.event_id });
      }
      const row = clean(e.old_row);
      if (!row) return json({ error: "ما قدرت أقرأ النسخة القديمة" }, 500);
      const { error: ue } = await SB.from("sttf_events").upsert(row);
      if (ue) return json({ error: ue.message }, 500);
      return json({ ok: true, restored: "saved", id: e.event_id, event: row });
    }
    if (action === "check") return json({ ok: true });
    return json({ error: "إجراء غير معروف" }, 400);
  } catch (_e) {
    return json({ error: "تعذّرت العملية" }, 500);
  }
});
