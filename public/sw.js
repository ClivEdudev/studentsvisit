// Map helper. The street map is one file (map.pmtiles) that the map code reads in small pieces
// ("Range" requests). Cloudflare Pages always sends the whole file instead, so this helper
// downloads it once, keeps it on the device, and answers each piece request from that copy.
// It handles only the map file; everything else goes to the network as usual.
const MAP = "/map.pmtiles";
const CACHE = "sv-map";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || url.pathname !== MAP || e.request.method === "HEAD") return;
  e.respondWith(serve(e.request));
});

let mapBytes = null;   // the whole file, kept in memory while this helper runs

async function load() {
  const cache = await caches.open(CACHE);
  let cached = await cache.match(MAP);
  // Use the stored copy unless the site has a newer map (different ETag).
  try {
    const head = await fetch(MAP, { method: "HEAD", cache: "no-store" });
    const fresh = head.headers.get("etag");
    if (cached && fresh && cached.headers.get("x-sv-etag") !== fresh) cached = null;
    if (!cached) {
      const res = await fetch(MAP, { cache: "no-store" });
      if (!res.ok) throw new Error("map " + res.status);
      const buf = await res.arrayBuffer();
      await cache.put(MAP, new Response(buf, { headers: { "content-type": "application/octet-stream", "x-sv-etag": fresh || "" } }));
      return buf;
    }
  } catch (_) { /* offline: fall back to the stored copy */ }
  if (!cached) throw new Error("map unavailable");
  return cached.arrayBuffer();
}

async function serve(req) {
  if (!mapBytes) mapBytes = load().catch((e) => { mapBytes = null; throw e; });
  let buf;
  try { buf = await mapBytes; } catch (_) { return new Response("Map unavailable", { status: 503 }); }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get("range") || "");
  if (!m) return new Response(buf, { headers: { "content-type": "application/octet-stream", "content-length": String(buf.byteLength) } });
  const a = +m[1], b = m[2] ? Math.min(+m[2], buf.byteLength - 1) : buf.byteLength - 1;
  return new Response(buf.slice(a, b + 1), { status: 206, headers: {
    "content-type": "application/octet-stream", "content-length": String(b - a + 1), "content-range": `bytes ${a}-${b}/${buf.byteLength}` } });
}
