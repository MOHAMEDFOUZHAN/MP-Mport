import { createClient } from "@supabase/supabase-js";
import { QRProfile, ProfileLink } from "./types";

const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || "https://toyeaxsrleefnfrznnry.supabase.co";
const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_t7_img-D7_CD7niRcBsS7g_zj2UEyxL";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

const CACHE_PREFIX = "mscape_qr_cache_";

export function getCachedProfile(slug: string): QRProfile | null {
  try {
    const cleanSlug = slug.trim().toLowerCase();
    const raw = sessionStorage.getItem(`${CACHE_PREFIX}${cleanSlug}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // 60-second cache TTL so admin edits reflect quickly
    if (parsed.timestamp && Date.now() - parsed.timestamp < 60 * 1000) {
      return parsed.profile as QRProfile;
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

export function cacheProfile(slug: string, profile: QRProfile): void {
  try {
    const cleanSlug = slug.trim().toLowerCase();
    sessionStorage.setItem(
      `${CACHE_PREFIX}${cleanSlug}`,
      JSON.stringify({ timestamp: Date.now(), profile })
    );
  } catch {
    // Ignore storage issues
  }
}

export async function fetchProfileBySlug(slug: string): Promise<QRProfile | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return null;

  try {
    let profileData: any = null;
    let linksData: any[] = [];

    // 1. Fast path: Vercel Edge-cached single-roundtrip endpoint
    try {
      const edgeRes = await fetch(`/api/profile?slug=${encodeURIComponent(cleanSlug)}`);
      if (edgeRes.ok) {
        const payload = await edgeRes.json();
        if (payload?.profile) {
          profileData = payload.profile;
          linksData = Array.isArray(payload.links) ? payload.links : [];
        }
      } else if (edgeRes.status === 404) {
        return null;
      }
    } catch {
      // Fall back to direct Supabase query (e.g. local vite dev)
    }

    // 2. Fallback: Direct Supabase REST query
    if (!profileData) {
      const { data: supaProfile, error: profileErr } = await supabase
        .from("qr_profiles")
        .select("*")
        .eq("slug", cleanSlug)
        .maybeSingle();

      if (profileErr || !supaProfile) {
        console.warn("Profile fetch result:", profileErr?.message || "Not found");
        return null;
      }
      profileData = supaProfile;

      const { data: supaLinks } = await supabase
        .from("profile_links")
        .select("*")
        .eq("profile_id", profileData.id)
        .eq("is_enabled", true)
        .order("display_order", { ascending: true });
      linksData = supaLinks || [];
    }

    // 3. Parse theme_config JSON if string or object
    let themeConfig = profileData.theme_config || {};
    if (typeof themeConfig === "string") {
      try {
        themeConfig = JSON.parse(themeConfig);
      } catch {
        themeConfig = {};
      }
    }

    const rawLinks = (linksData || []).map((l: any) => {
      let extra = l.extra_data || {};
      if (typeof extra === "string") {
        try {
          extra = JSON.parse(extra);
        } catch {
          extra = {};
        }
      }
      return {
        ...l,
        extra_data: extra,
      } as ProfileLink;
    });

    const profile: QRProfile = {
      id: String(profileData.id),
      user_id: profileData.user_id,
      slug: profileData.slug,
      profile_name: profileData.profile_name || profileData.business_name,
      business_name: profileData.business_name || profileData.profile_name || "Business Profile",
      description: profileData.description || "",
      logo_url: profileData.logo_url,
      theme_config: themeConfig,
      is_active: profileData.is_active ?? true,
      is_suspended: profileData.is_suspended ?? false,
      qr_code_url: profileData.qr_code_url,
      created_at: profileData.created_at,
      updated_at: profileData.updated_at,

      // Convenience mappings
      contact_phone: profileData.contact_phone || themeConfig.contact_phone || "",
      contact_email: profileData.contact_email || themeConfig.contact_email || "",
      address: profileData.address || themeConfig.address || "",
      business_hours: profileData.business_hours || themeConfig.business_hours || "",
      announcement: profileData.announcement || themeConfig.announcement || "",
      client_name: profileData.client_name || themeConfig.client_name || "",
      client_phone: profileData.client_phone || themeConfig.client_phone || "",
      plan_price: profileData.plan_price || themeConfig.plan_price || "499",
      currency: profileData.currency || themeConfig.currency || "₹",
      expiry_date: profileData.expiry_date || themeConfig.expiry_date || "",
      inactive_message: profileData.inactive_message || themeConfig.inactive_message || "",
      admin_contact: profileData.admin_contact || themeConfig.admin_contact || "",
      qr_dark: profileData.qr_dark || themeConfig.qr_dark || "#5B4C3A",
      qr_light: profileData.qr_light || themeConfig.qr_light || "#FFFFFF",

      links: rawLinks,
    };

    cacheProfile(cleanSlug, profile);
    return profile;
  } catch (err) {
    console.error("fetchProfileBySlug error:", err);
    return null;
  }
}

export function getOrCreateVisitorId(): string {
  try {
    const key = "mport_visitor_id";
    let vid = localStorage.getItem(key);
    if (!vid) {
      vid = "v_" + Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
      localStorage.setItem(key, vid);
    }
    return vid;
  } catch {
    return "v_anon_" + Math.random().toString(36).substring(2, 10);
  }
}

async function sendAnalyticsEvent(payload: Record<string, any>) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/analytics_events`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking
  }
}

export async function recordProfileVisit(profileId: string) {
  const visitorId = getOrCreateVisitorId();
  await sendAnalyticsEvent({
    profile_id: profileId,
    event_type: "profile_visit",
    visitor_ip_hash: visitorId,
    device_type: /Mobile|Android|iPhone|iPad/i.test(navigator.userAgent) ? "mobile" : "desktop",
    user_agent: navigator.userAgent.substring(0, 250),
    referer: document.referrer.substring(0, 250) || "direct_qr",
  });
}

export async function recordLinkClick(profileId: string, linkId: string) {
  const visitorId = getOrCreateVisitorId();
  await sendAnalyticsEvent({
    profile_id: profileId,
    link_id: linkId,
    event_type: "link_click",
    visitor_ip_hash: visitorId,
    device_type: /Mobile|Android|iPhone|iPad/i.test(navigator.userAgent) ? "mobile" : "desktop",
    user_agent: navigator.userAgent.substring(0, 250),
    referer: window.location.pathname.substring(0, 250),
  });
}

