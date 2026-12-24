const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL || "https://toyeaxsrleefnfrznnry.supabase.co";
const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_t7_img-D7_CD7niRcBsS7g_zj2UEyxL";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const rawSlug = Array.isArray(req.query?.slug) ? req.query.slug[0] : req.query?.slug;
  const cleanSlug = String(rawSlug || "").trim().toLowerCase();
  if (!cleanSlug || !/^[a-z0-9_-]+$/.test(cleanSlug)) {
    return res.status(400).json({ error: "Invalid slug" });
  }

  try {
    const url = `${SUPABASE_URL}/rest/v1/qr_profiles?slug=eq.${encodeURIComponent(
      cleanSlug
    )}&select=*,profile_links(*)&limit=1`;

    const supaRes = await fetch(url, {
      method: "GET",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
    });

    if (!supaRes.ok) {
      return res.status(502).json({ error: "Upstream error" });
    }

    const rows = await supaRes.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
      return res.status(404).json({ error: "Profile not found" });
    }

    const profileData = rows[0];
    const links = Array.isArray(profileData.profile_links)
      ? profileData.profile_links
          .filter((l) => l && l.is_enabled !== false)
          .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
      : [];

    delete profileData.profile_links;

    // Edge CDN cache for 60s + background revalidation for 5m
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json({ profile: profileData, links });
  } catch {
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
