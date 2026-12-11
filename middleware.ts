import { next } from "@vercel/edge";
import type { RequestContext } from "@vercel/edge";

export const config = {
  // Run on page navigations only: skip API, build assets, and any path with a
  // file extension (favicon, images, etc.).
  matcher: "/((?!api|assets|_next|.*\\..*).*)",
};

// Known AI-assistant referer hosts. Mirrors analytics-hub's canonical list
// (convex/lib/aiSources.ts) — keep in sync. Term must sit on a host-segment
// boundary so youtube.com doesn't match "you", etc.
const AI_REFERER_RE =
  /(^|\.)(chatgpt|openai|perplexity|copilot|claude\.ai|gemini\.google|bard\.google|you|grok|x\.ai|deepseek|mistral)(\.|$)/i;

// Skip crawlers/bots so the page-hit count reflects real visits.
const BOT_UA_RE =
  /bot|crawl|spider|slurp|gptbot|claudebot|ccbot|facebookexternalhit|embedly|preview|lighthouse|headless|monitor|pingdom|uptime|curl|wget|python|httpx|aiohttp|go-http-client|node-fetch|undici|axios|okhttp|java\/|libwww|httpclient|postman|insomnia/i;

// AI assistants fetching a page for a user, or indexing it for AI search.
// Checked before BOT_UA_RE, which would drop them. Mirrors analytics-hub
// convex/lib/aiFetchers.ts: keep the names and order in sync.
const AI_FETCHER_UA: Array<[RegExp, string]> = [
  [/ChatGPT-User\//i, "chatgpt-user"],
  [/OAI-SearchBot\//i, "oai-searchbot"],
  [/Perplexity-User\//i, "perplexity-user"],
  [/PerplexityBot\//i, "perplexitybot"],
  [/Claude-User/i, "claude-user"],
  [/Claude-SearchBot/i, "claude-searchbot"],
  [/MistralAI-User\//i, "mistralai-user"],
  [/DuckAssistBot\//i, "duckassistbot"],
  [/Google-Agent/i, "google-agent"],
  [/Google-GeminiNotebook/i, "google-gemininotebook"],
];
function aiFetcher(ua: string): string | undefined {
  for (const [re, name] of AI_FETCHER_UA) if (re.test(ua)) return name;
  return undefined;
}

// The SPA answers every path with 200, so beacon only the routes the app has
// (/ and /admin/*). Any other path would add a row in analytics-hub.
function isRealPagePath(path: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, "");
  return p === "" || p === "/admin" || p.startsWith("/admin/");
}

// Consent-free page beacon (Vercel Edge Middleware, framework-agnostic). Counts
// every non-bot page load server-side and flags AI-referred ones — no cookie,
// no PII — so it's unaffected by GA consent gates and ad-blockers. Mirrors the
// Next-app middleware; the hub records pageviewHits (+ aiReferralHits when the
// referer is an AI host).
export default function middleware(request: Request, context: RequestContext) {
  const url = process.env.PAGE_BEACON_URL;
  const secret = process.env.AI_BEACON_SECRET;
  if (url && secret) {
    const ua = request.headers.get("user-agent") ?? "";
    const fetcher = aiFetcher(ua);
    if (fetcher || (ua && !BOT_UA_RE.test(ua))) {
      const u = new URL(request.url);
      let referer: string | undefined;
      const ref = request.headers.get("referer");
      if (ref) {
        try {
          const host = new URL(ref).hostname;
          if (host !== u.hostname && AI_REFERER_RE.test(host)) referer = host;
        } catch {
          // ignore unparseable Referer
        }
      }
      if (isRealPagePath(u.pathname)) {
        context.waitUntil(
          fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json", "x-beacon-secret": secret },
            body: JSON.stringify({
              domain: u.hostname,
              path: u.pathname,
              ...(fetcher ? { fetcher } : { referer }),
            }),
          }).catch(() => {}),
        );
      }
    }
  }
  return next();
}
