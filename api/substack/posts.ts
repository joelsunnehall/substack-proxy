import type { VercelRequest, VercelResponse } from "@vercel/node";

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

/* ---------- Helpers ---------- */
function stripHtml(html?: string): string {
  if (!html) return "";
  let t = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ");
  t = t.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  return t.replace(/\u00A0/g, " ")
    .replace(/\r?\n|\t/g, " ")
    .replace(/ +/g, " ")
    .trim();
}

function truncateAtWord(s: string, max = 240): string {
  if (!s) return "";
  if (s.length <= max) return s;
  const slice = s.slice(0, max);
  const lastSpace = slice.lastIndexOf(" ");
  return (lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim() + "…";
}

function pickExcerpt(p: any, max = 240): string {
  const fromBody = (typeof p.body_text === "string" && p.body_text) || stripHtml(p.body_html);
  const fromDesc = stripHtml(p.description);
  const fromSub = stripHtml(p.subtitle);

  let chosen = stripHtml(fromBody || fromDesc || fromSub || "");
  chosen = truncateAtWord(chosen, max);

  const sub = stripHtml(p.subtitle || "");
  if (chosen && sub && chosen.toLowerCase() === truncateAtWord(sub, max).toLowerCase()) {
    const alt = stripHtml(fromBody ? fromDesc || fromSub : fromBody || fromSub);
    const altTrunc = truncateAtWord(alt, max);
    if (altTrunc && altTrunc.toLowerCase() !== truncateAtWord(sub, max).toLowerCase()) {
      return altTrunc;
    }
  }

  return chosen;
}

/* ---------- Normalization ---------- */
function normalizePosts(domain: string, raw: any[]): Insight[] {
  return raw.map((p: any) => {
    const title = p.title ?? p.headline ?? "Untitled";
    const subtitle = stripHtml(p.subtitle || "");
    const excerpt = pickExcerpt(p, 240);

    const date =
      p.published_at ??
      p.publish_date ??
      p.posted_at ??
      p.created_at ??
      p.date ??
      null;

    return {
      id: String(p.id ?? p.slug ?? p.hash_id ?? p.canonical_url ?? Math.random()),
      title,
      subtitle,
      excerpt,
      category: p.section?.name ?? p.type ?? "Insight",
      pubDate: date || "Unknown date",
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
    };
  });
}

/* ---------- Handler ---------- */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const domain = (req.query.domain as string) || process.env.DEFAULT_DOMAIN || "brightshift";
  const limitRaw = String(req.query.limit ?? process.env.DEFAULT_LIMIT ?? DEFAULT_LIMIT);
  const limit = Math.max(1, Math.min(50, parseInt(limitRaw, 10) || DEFAULT_LIMIT));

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

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (!data.length) {
      res.status(502).json({ ok: false, message: "No posts available" });
      return;
    }

    const items = normalizePosts(domain, data).slice(0, limit);
    res.status(200).json({ ok: true, source, items });
  } catch (err: any) {
    res.status(500).json({ ok: false, message: err?.message || String(err) });
  }
}
