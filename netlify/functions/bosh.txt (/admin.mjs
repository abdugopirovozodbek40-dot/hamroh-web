import { getStore } from "@netlify/blobs";
// Admin statistikasi. Faqat ADMIN_PASSWORD bilan ochiladi.
import { timingSafeEqual } from "node:crypto";

const safeEq = (a, b) => {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && timingSafeEqual(A, B);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const pw = process.env.ADMIN_PASSWORD || "";
  const key = req.headers.get("x-admin-key") || "";
  if (!pw) return json({ error: "no_password_set" }, 503);
  if (!safeEq(key, pw)) { await sleep(900); return json({ error: "auth" }, 401); }

  const url = new URL(req.url);
  const days = Math.min(60, Math.max(1, parseInt(url.searchParams.get("days") || "14", 10) || 14));
  const now = Date.now();
  const st = store();

  const events = [];
  for (let i = 0; i < days; i++) {
    const prefix = dayOf(now - i * 864e5) + "/";
    for await (const page of st.list({ prefix, paginate: true })) {
      for (const bl of page.blobs) {
        const [ts, t, d, s, x] = bl.key.slice(prefix.length).split("_");
        if (ts && t && d) events.push({ ts: +ts, t, d, s, x: x === "0" ? "" : x });
      }
    }
  }
  events.sort((a, b) => a.ts - b.ts);

  const perDay = {};
  for (let i = days - 1; i >= 0; i--) {
    perDay[dayOf(now - i * 864e5)] = { day: dayOf(now - i * 864e5), opens: 0, users: new Set(), ai: 0, meas: 0, emg: 0, fresh: 0 };
  }
  const devices = new Set(), devDays = {}, sess = {}, hours = Array(24).fill(0);
  const dis = {}, aiModes = {}, meas = {};
  let emg = 0, fresh = 0;

  for (const e of events) {
    const day = dayOf(e.ts), D = perDay[day];
    devices.add(e.d);
    (devDays[e.d] ||= new Set()).add(day);
    if (D) D.users.add(e.d);
    if (e.t === "open") {
      if (D) D.opens++;
      hours[new Date(e.ts + 5 * 36e5).getUTCHours()]++;
      sess[e.s] = { d: e.d, open: e.ts, leave: null, dur: null };
    } else if (e.t === "leave") {
      const s = (sess[e.s] ||= { d: e.d, open: null, leave: null, dur: null });
      s.leave = e.ts; s.dur = parseInt(e.x, 10) || 0;
    } else if (e.t === "ai") {
      if (D) D.ai++; aiModes[e.x || "?"] = (aiModes[e.x || "?"] || 0) + 1;
    } else if (e.t === "meas") {
      if (D) D.meas++; meas[e.x] = (meas[e.x] || 0) + 1;
    } else if (e.t === "emg") {
      if (D) D.emg++; emg++;
    } else if (e.t === "new") {
      if (D) D.fresh++; fresh++; dis[e.x || "?"] = (dis[e.x || "?"] || 0) + 1;
    }
  }

  const all = Object.values(sess);
  const done = all.filter((s) => s.dur != null && s.dur > 0 && s.dur < 7200);
  const avgDur = done.length ? Math.round(done.reduce((a, s) => a + s.dur, 0) / done.length) : 0;
  const todayKey = dayOf(now);
  const sessions = all
    .filter((s) => s.open || s.leave)
    .sort((a, b) => (b.open || b.leave) - (a.open || a.leave))
    .slice(0, 150)
    .map((s) => ({
      dev: s.d.slice(0, 6), open: s.open, leave: s.leave, dur: s.dur,
      active: !s.leave && s.open && now - s.open < 30 * 60 * 1000,
    }));

  return json({
    days, generated: now,
    totals: {
      users: devices.size,
      todayUsers: perDay[todayKey]?.users.size || 0,
      newUsers: fresh,
      sessions: all.length,
      avgDur,
      ai: Object.values(aiModes).reduce((a, b) => a + b, 0),
      emg,
      returning: Object.values(devDays).filter((s) => s.size >= 2).length,
      activeNow: sessions.filter((s) => s.active).length,
    },
    perDay: Object.values(perDay).map((d) => ({ ...d, users: d.users.size })),
    hours, disease: dis, aiModes, measures: meas, sessions,
  });
};

export const config = { path: "/api/admin" };
