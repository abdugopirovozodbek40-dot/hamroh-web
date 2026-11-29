import { getStore } from "@netlify/blobs";

// Anonim hodisalar jurnali (Netlify Blobs).
// Har bir hodisa alohida kalit: KUN/VAQT_TUR_QURILMA_SESSIYA_QOSHIMCHA
// Ma'lumotning o'zi kalit ichida turadi, shuning uchun admin panel tez ishlaydi.

const store = () => getStore("hamroh-events");

const LIB_ID = /^[a-z0-9]{6,20}$/;
const LIB_EX = /^[a-z0-9-]{0,16}$/;
const CLIENT_TYPES = new Set(["open", "leave", "new", "meas", "emg"]);
const ALL_TYPES = new Set([...CLIENT_TYPES, "ai"]);

// Toshkent vaqti (UTC+5) bo'yicha kun
const dayOf = (ts) => new Date(ts + 5 * 36e5).toISOString().slice(0, 10);

async function logEvent({ d, s, t, x }, ts = Date.now()) {
  if (!ALL_TYPES.has(t) || !LIB_ID.test(String(d)) || !LIB_ID.test(String(s))) return false;
  let extra = String(x ?? "").toLowerCase();
  if (!LIB_EX.test(extra)) extra = "";
  await store().set(`${dayOf(ts)}/${ts}_${t}_${d}_${s}_${extra || "0"}`, "1");
  return true;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, x-admin-key",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS },
  });

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const raw = await req.text();
  if (raw.length > 400) return json({ error: "size" }, 413);
  let b;
  try { b = JSON.parse(raw); } catch { return json({ error: "json" }, 400); }
  if (!b || !CLIENT_TYPES.has(b.t)) return json({ error: "type" }, 400);
  try { await logEvent({ d: b.d, s: b.s, t: b.t, x: b.x }); } catch (e) { console.error("track", e); }
  return new Response(null, { status: 204, headers: CORS });
};

export const config = { path: "/api/track" };
