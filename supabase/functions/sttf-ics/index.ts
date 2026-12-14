// Edge Function: sttf-ics — رابط اشتراك تقويم (webcal) يتحدث تلقائياً من جدول sttf_events
// GET ?cat=sport,holiday  (اختياري: فئات مفصولة بفواصل)
//     ?type=أولاد,ثانيا   (اختياري: أنواع البطولات)
//     ?alarm=0            (اختياري: بدون تنبيه قبل يوم)
import { createClient } from "npm:@supabase/supabase-js@2";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CATS: Record<string, { label: string; short: string }> = {
  sport: { label: "المواعيد الرياضية", short: "رياضية" },
  para: { label: "البارالمبية", short: "بارالمبية" },
  asia: { label: "البطولات الآسيوية", short: "آسيوية" },
  study: { label: "المواعيد الدراسية", short: "دراسية" },
  holiday: { label: "الإجازات الرسمية", short: "إجازات" },
  mine: { label: "مواعيد أخرى", short: "أخرى" },
};
const TYPES: Record<string, string> = {
  "أولاد": "دوري الأولاد", "بنات": "دوري البنات والسيدات", "فردي": "بطولات الفردي",
  "ثانيا": "دوري ثانيا والدرجة الأولى", "صعود": "بطولات الصعود", "كأس": "كأس الاتحاد",
};
const PARA: Record<string, string> = { "فرق": "الفرق", "فردي": "الفردي", "زوجي": "الزوجي" };
const PUBLIC_URL = "https://sttf-calendar.vercel.app/";

const fH = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const D = (s: string) => new Date(s + "T00:00:00Z");
const hTxt = (s: string) => fH.format(D(s));
const isIso = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const ymd = (s: string) => s.replace(/-/g, "");
const nextDay = (s: string) => new Date(D(s).getTime() + 864e5).toISOString().slice(0, 10);
const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const esc = (s: unknown) =>
  String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const enc = new TextEncoder();
function fold(line: string) {
  let out = "", cur = "", len = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (len + b > 73) { out += cur + "\r\n "; cur = ""; len = 1; }
    cur += ch; len += b;
  }
  return out + cur;
}
const placeTxt = (p: string | null) =>
  !p ? "" : p.trim().toUpperCase() === "TBD" ? "المكان سيُعلن لاحقاً" : p;
const list = (v: string | null) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : []);

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const u = new URL(req.url);
  const cats = list(u.searchParams.get("cat")).filter((c) => c in CATS);
  const types = list(u.searchParams.get("type"));
  const alarm = u.searchParams.get("alarm") !== "0";

  let q = SB.from("sttf_events").select("*").order("start_date", { ascending: true }).limit(2000);
  if (cats.length) q = q.in("cat", cats);
  if (types.length) q = q.in("type", types);
  const { data, error } = await q;
  if (error) return new Response("error", { status: 500 });

  let name = "الاتحاد السعودي لكرة الطاولة 2026/2027";
  if (cats.length === 1) name += " — " + CATS[cats[0]].short;
  if (types.length === 1 && TYPES[types[0]]) name += " — " + TYPES[types[0]];

  const L = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//STTF//Season Calendar 2026-2027//AR", "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH", "X-WR-CALNAME:" + esc(name), "X-WR-TIMEZONE:Asia/Riyadh",
    "X-WR-CALDESC:" + esc("البرنامج الزمني للاتحاد السعودي لكرة الطاولة — يتحدث تلقائياً"),
    "REFRESH-INTERVAL;VALUE=DURATION:PT3H", "X-PUBLISHED-TTL:PT3H",
    "BEGIN:VTIMEZONE", "TZID:Asia/Riyadh", "BEGIN:STANDARD", "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0300", "TZOFFSETTO:+0300", "TZNAME:+03", "END:STANDARD", "END:VTIMEZONE",
  ];
  const now = utcStamp(new Date());
  for (const e of data ?? []) {
    if (!isIso(e.start_date) || !e.title) continue;
    const end = isIso(e.end_date) && e.end_date >= e.start_date ? e.end_date : e.start_date;
    const mod = e.updated_at ? utcStamp(new Date(e.updated_at)) : now;
    const tl = e.type ? (e.cat === "para" ? PARA : TYPES)[e.type] : "";
    const cat = CATS[e.cat] || CATS.mine;
    L.push("BEGIN:VEVENT", "UID:" + e.id + "@sttf-calendar", "DTSTAMP:" + mod, "LAST-MODIFIED:" + mod,
      "SUMMARY:" + esc(e.title));
    if (e.start_time && /^\d{2}:\d{2}/.test(e.start_time)) {
      const [h, m] = e.start_time.split(":").map(Number);
      const eh = Math.min(h + 2, 23);
      L.push("DTSTART;TZID=Asia/Riyadh:" + ymd(e.start_date) + "T" + String(h).padStart(2, "0") + String(m).padStart(2, "0") + "00",
        "DTEND;TZID=Asia/Riyadh:" + ymd(end) + "T" + String(eh).padStart(2, "0") + String(m).padStart(2, "0") + "00");
    } else {
      L.push("DTSTART;VALUE=DATE:" + ymd(e.start_date), "DTEND;VALUE=DATE:" + ymd(nextDay(end)));
    }
    const place = placeTxt(e.place);
    if (place) L.push("LOCATION:" + esc(place));
    const hij = e.start_date === end ? hTxt(e.start_date) : "من " + hTxt(e.start_date) + " إلى " + hTxt(end);
    L.push("DESCRIPTION:" + esc(cat.label + (tl ? " — " + tl : "") + "\nهجري: " + hij +
      (e.approx ? "\n(تاريخ تقريبي)" : "") + (e.notes ? "\n" + e.notes : "") + "\n" + PUBLIC_URL + "?event=" + encodeURIComponent(e.id)));
    L.push("CATEGORIES:" + esc(cat.short), "URL:" + PUBLIC_URL + "?event=" + encodeURIComponent(e.id));
    if (e.approx) L.push("STATUS:TENTATIVE");
    if (alarm && (e.cat === "sport" || e.cat === "para" || e.cat === "asia")) {
      L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(e.title), "TRIGGER:-P1D", "END:VALARM");
    }
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  const body = L.map(fold).join("\r\n") + "\r\n";
  return new Response(req.method === "HEAD" ? null : body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="sttf-2026-2027.ics"',
      "Cache-Control": "public, max-age=900",
      "Access-Control-Allow-Origin": "*",
    },
  });
});
