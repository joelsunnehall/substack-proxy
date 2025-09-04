// api/substack/posts.ts
import type { VercelRequest, VercelResponse } from "@vercel/node";

/**
 * Brightshift Substack → Vercel proxy
 * - Fetches Substack JSON server-side (no CORS in Framer)
 * - Normalizes fields for the UI
 * - Edge-cached for 5 minutes
 */

const DEFAULT_LIMIT = 9;

type Insight = {
  id: string;
  title: string;
  subtitle?: string;
  excerpt?: string;
  category?: string;
  pubDate?: string;
  link: string;
  imageUrl?: string;
  author?: string;
};

// --- Utils -----------------------------------------------------------------

function cors(res: VercelResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function normalizePosts(domain: string, raw: any[]): Insight[] {
  return raw.map((p: any) => ({
    id: String(p.id ?? p.slug ?? p.hash_id ?? p.canonical_url ?? Math.random()),
    title: p.title ?? p.headline ?? "Untitled",
    subtitle: p.subtitle ?? "",
    excerpt:
      p.description ??
      p.excerpt ??
      (typeof p.body_text === "string" ? p.body_text.slice(0, 240) : ""),
    category: p.section?.name ?? p.type ?? "Insight",
    pubDate: p.published_at ?? p.posted_at ?? p.date ?? null,
    link:
      p.canonical_url ??
      p.url ??
      `https://${domain}.substack.com/p/${p.slug ?? ""}`,
    imageUrl:
      p.cover_image ??
      p.image ??
      p.social_image ??
      (p.cover_image_aspect_ratio ? p.cover_image_aspect_ratio.image : ""),
    author:
      p.author?.name ??
      (Array.isArray(p.authors) && p.authors[0]?.name) ??
      "",
  }));
}

// --- Handler ---------------------------------------------------------------

export default async function handler(req: VercelRequest, res: VercelResponse) {
  cors(res);
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const domain =
    (req.query.domain as string) ||
    process.env.DEFAULT_DOMAIN ||
    "brightshift";

  const limit = (() => {
    const n = parseInt(String(req.query.limit ?? process.env.DEFAULT_LIMIT ?? DEFAULT_LIMIT), 10);
    return Math.max(1, Math.min(50, isNaN(n) ? DEFAULT_LIMIT : n));
  })();

  // Try primary endpoint first, then fall back
  const endpoints = [
    `https://${domain}.substack.com/api/v1/posts?limit=${limit}`,
    `https://${domain}.substack.com/api/v1/archive?limit=${limit}`,
  ];

  try {
    let data: any[] = [];
    let source = "";

    for (const url of endpoints) {
      const r = await fetch(url, {
        headers: {
          "User-Agent": "Brightshift-Framer-Proxy/1.0",
          Accept: "application/json",
        },
        // Substack is public content; no credentials needed
      });

      if (!r.ok) continue;

      const json = await r.json();
      const arr = Array.isArray(json) ? json : json?.posts || [];
      if (arr.length) {
        data = arr;
        source = url;
        break;
      }
    }

    // Edge cache
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (!data.length) {
      res.status(502).json({ ok: false, message: "No posts available" });
      return;
    }

    const items = normalizePosts(domain, data).slice(0, limit);
    res.status(200).json({ ok: true, source, items });
  } catch (err: any) {
    res
      .status(500)
      .json({ ok: false, message: err?.message || String(err) });
  }
}
