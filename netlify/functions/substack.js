// Reads your Substack RSS feed on the server (browsers can't fetch it directly)
// and returns the latest posts as JSON. Handle comes from public/site.config.json.
const config = require("../../public/site.config.json");

const decode = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

const tag = (xml, name) => {
  const m = xml.match(new RegExp("<" + name + "[^>]*>([\\s\\S]*?)</" + name + ">"));
  return m ? decode(m[1]).trim() : "";
};

const plain = (html) =>
  decode(html)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const reply = (status, body, cache) => ({
  statusCode: status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": cache || "no-store",
  },
  body: JSON.stringify(body),
});

const short = (t) => (t.length > 180 ? t.slice(0, 177).trimEnd() + "..." : t);
const get = async (url, accept) => {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; portfolio feed reader)", Accept: accept },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error("returned " + res.status);
  return res;
};

// first choice: the RSS feed
async function fromRss(feed) {
  const xml = await (await get(feed, "application/rss+xml, application/xml, text/xml, */*")).text();
  return xml
    .split(/<item[\s>]/)
    .slice(1, 7)
    .map((chunk) => {
      const body = chunk.split("</item>")[0];
      const summary = plain(tag(body, "description")) || plain(tag(body, "content:encoded"));
      return { title: plain(tag(body, "title")), link: tag(body, "link"), date: tag(body, "pubDate"), summary: short(summary) };
    });
}

// backup: substack's own post list, used if the RSS feed is refused
async function fromArchive(host) {
  const posts = await (await get("https://" + host + "/api/v1/archive?sort=new&limit=6", "application/json")).json();
  return posts.slice(0, 6).map((p) => ({
    title: plain(String(p.title || "")),
    link: p.canonical_url || "",
    date: p.post_date || "",
    summary: short(plain(String(p.subtitle || p.description || ""))),
  }));
}

exports.handler = async () => {
  const s = config.substack || {};
  const handle = String(s.handle || "").trim().replace(/^@/, "");
  let feed = String(s.feedUrl || "").trim();

  if (!feed && /^[a-z0-9-]+$/i.test(handle)) feed = "https://" + handle + ".substack.com/feed";
  if (!/^https:\/\//.test(feed)) return reply(200, { items: [] });

  let host = "";
  try { host = new URL(feed).host; } catch (e) { return reply(200, { items: [] }); }

  const clean = (items) => items.filter((p) => p.title && /^https:\/\//.test(p.link));
  let items = [];
  let why = "";
  try { items = clean(await fromRss(feed)); } catch (e) { why = "feed " + e.message; }
  if (!items.length) {
    try { items = clean(await fromArchive(host)); } catch (e) { why += (why ? "; " : "") + "archive " + e.message; }
  }
  if (!items.length) return reply(502, { items: [], error: why || "no posts found" });
  return reply(200, { items }, "public, max-age=600");
};
