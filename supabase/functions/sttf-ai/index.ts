// Edge Function: sttf-ai — قراءة جدول المواعيد من صورة بالذكاء الاصطناعي (المفتاح محفوظ في السيرفر فقط)
import { createClient } from "npm:@supabase/supabase-js@2";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const KEY = (Deno.env.get("ANTHROPIC_API_KEY") ?? "").replace(/\s+/g, "");
const MODEL = (Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5").trim();
const HOURLY_LIMIT = 40;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const PROMPT = `This image contains a schedule/table of events (likely in Arabic, possibly a Saudi Table Tennis Federation season schedule). Extract EVERY event row.
Return ONLY a JSON object, no prose, no markdown fences, in this exact shape:
{"events":[{"title":"","start":"YYYY-MM-DD","end":"YYYY-MM-DD","calendar":"gregorian","place":"","type":"","notes":""}]}
Rules:
- Keep titles and places exactly as written (Arabic). Do not translate.
- Dates in the table are usually DD/MM/YYYY. A range like "05-09/10/2026" means start 2026-10-05, end 2026-10-09. "7-9/01/2027" means 2027-01-07 to 2027-01-09.
- If dates are Hijri, set "calendar":"hijri" and write the Hijri date as YYYY-MM-DD (e.g. 1448-05-12). Do not convert.
- If a single date, start = end.
- If the place is "TBD" or not announced, write "TBD".
- "type" must be one of: "أولاد" (boys league), "بنات" (girls/women league), "فردي" (singles championship), "ثانيا" (second/first division league), "صعود" (promotion championship), "كأس" (federation cup); for Paralympic events use only "فرق" (teams), "فردي" (singles) or "زوجي" (doubles); or "" if unclear.
- Put any other info (number of days, remarks) in "notes".
- If the image is not a schedule, return {"events":[]}.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!KEY) return json({ error: "الخدمة غير مهيأة بعد" }, 503);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const data = body?.image, media = body?.media ?? "image/jpeg";
  if (typeof data !== "string" || data.length < 100 || data.length > 7_000_000) return json({ error: "صورة غير صالحة" }, 400);
  if (!["image/jpeg", "image/png", "image/webp"].includes(media)) return json({ error: "نوع صورة غير مدعوم" }, 400);

  // حد استخدام بسيط لحماية الرصيد
  const since = new Date(Date.now() - 3600e3).toISOString();
  const { count } = await SB.from("sttf_ai_usage").select("id", { count: "exact", head: true }).gte("at", since);
  if ((count ?? 0) >= HOURLY_LIMIT) return json({ error: "تم الوصول للحد المسموح هذه الساعة، حاول لاحقاً" }, 429);
  await SB.from("sttf_ai_usage").insert({});

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8000,
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: media, data } },
          { type: "text", text: PROMPT },
        ] }],
      }),
    });
    const out = await r.json().catch(() => ({} as any));
    if (!r.ok) return json({ error: "تعذّرت القراءة", status: r.status, detail: (typeof out?.error?.message === "string" ? out.error.message : "") }, 502);
    const text = (out.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    const a = text.indexOf("{"), b = text.lastIndexOf("}");
    if (a < 0 || b < a) return json({ events: [] });
    const parsed = JSON.parse(text.slice(a, b + 1));
    const events = Array.isArray(parsed?.events) ? parsed.events.slice(0, 300) : [];
    return json({ events });
  } catch (_e) {
    return json({ error: "تعذّرت القراءة" }, 502);
  }
});
