import crypto from "node:crypto";

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL || "https://toyeaxsrleefnfrznnry.supabase.co";
const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_t7_img-D7_CD7niRcBsS7g_zj2UEyxL";

// Override in Vercel Project Settings -> Environment Variables -> EXPIRING_API_KEY
const API_KEY =
  process.env.EXPIRING_API_KEY || "mpose_ro_9d4e7a2b5c81f036a4e29d7b1c6f83a5";

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getTodayIstDate() {
  // Current date in IST (UTC+05:30) as YYYY-MM-DD
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function diffDays(fromYmd, toYmd) {
  const [fy, fm, fd] = fromYmd.split("-").map(Number);
  const [ty, tm, td] = toYmd.split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (1000 * 60 * 60 * 24));
}

function resolvePlanLabel(themeCfg) {
  const rawPrice = String(themeCfg?.plan_price ?? "1450").replace(/[^0-9.]/g, "");
  const price = parseFloat(rawPrice) || 0;
  const status = String(themeCfg?.payment_status ?? "").toLowerCase();
  if (price === 0 || status === "trial") return "7-Day Free Trial";
  if (price >= 3000) return "Virtual Photo Capturing (One-Time)";
  return "11 Months Unlimited";
}

export default async function handler(req, res) {
  // 1. Strict READ-ONLY: allow only GET
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method Not Allowed. Read-only endpoint." });
  }

  // 2. Verify Bearer API Key
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || !safeEqual(token, API_KEY)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // 3. Parse ?days=3 (clamped 0..365)
  const rawDays = Array.isArray(req.query?.days) ? req.query.days[0] : req.query?.days;
  const parsedDays = rawDays !== undefined ? Number.parseInt(String(rawDays), 10) : 3;
  const daysWindow = Number.isFinite(parsedDays) ? Math.min(Math.max(parsedDays, 0), 365) : 3;

  try {
    // 4. Read-only query to Supabase (active, non-suspended profiles only)
    const url = `${SUPABASE_URL}/rest/v1/qr_profiles?select=business_name,is_active,is_suspended,theme_config,profile_links(link_type,url)&is_active=eq.true&is_suspended=eq.false`;
    const supaRes = await fetch(url, {
      method: "GET",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
    });

    if (!supaRes.ok) {
      return res.status(502).json({ error: "Failed to query subscriptions" });
    }

    const rows = await supaRes.json();
    const todayYmd = getTodayIstDate();
    const results = [];

    for (const row of rows) {
      const cfg =
        typeof row.theme_config === "string"
          ? JSON.parse(row.theme_config)
          : row.theme_config || {};

      const expiryDate = String(cfg.expiry_date || "").trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) continue;

      const daysLeft = diffDays(todayYmd, expiryDate);
      if (daysLeft >= 0 && daysLeft <= daysWindow) {
        let phone = String(cfg.client_phone || cfg.contact_phone || "").replace(/[^0-9+]/g, "");
        if (!phone && Array.isArray(row.profile_links)) {
          const linkMatch = row.profile_links.find(
            (l) => l && (l.link_type === "whatsapp" || l.link_type === "phone") && l.url
          );
          if (linkMatch) {
            phone = String(linkMatch.url).replace(/[^0-9]/g, "");
            if (phone.length === 12 && phone.startsWith("91")) {
              phone = phone.slice(2);
            }
          }
        }
        const clientName = String(cfg.client_name || row.business_name || "").trim();

        results.push({
          client_name: clientName || row.business_name || "Client",
          phone,
          plan: resolvePlanLabel(cfg),
          subscription_end_date: expiryDate,
          days_left: daysLeft,
        });
      }
    }

    results.sort((a, b) => a.days_left - b.days_left);

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(results);
  } catch (err) {
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
