/**
 * A private origin for one reviewed localhost app.
 *
 * Serving a fetched copy of the page from the review server's own origin breaks
 * every relative URL the app owns: `fetch("/api/...")` hits the review server
 * (and its token guard), `url(fonts/…)` inside an inline <style> 404s, and any
 * app route that collides with /api/, /artifact/, /s/ is shadowed outright.
 *
 * A dedicated port fixes all three by construction — the app gets a complete
 * origin of its own, and every relative URL resolves back through here.
 */
import http from "node:http";
import { Readable } from "node:stream";

/** Headers that describe a single hop and must never be relayed onward. */
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/**
 * Cache-buster the review chrome adds to force a real reload. Stripped here so
 * the app never sees a parameter its own router did not put there.
 */
export const BUST_PARAM = "__hr";

const MAX_BODY_BYTES = 24 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const isHtml = (type) => /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(type || "");

/**
 * Only a document navigation gets the review SDK. An HTML *fragment* fetched by
 * the app's own code must come back exactly as the app sent it.
 */
function wantsDocument(req) {
  const dest = req.headers["sec-fetch-dest"];
  if (dest) return dest === "document" || dest === "iframe" || dest === "frame";
  return /text\/html/i.test(String(req.headers.accept || ""));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readCapped(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error("page larger than 24MB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Start a loopback origin that forwards to `targetOrigin` and nothing else.
 *
 * @param {string} targetOrigin  e.g. "http://127.0.0.1:8788" — must be loopback.
 * @param {{injectHtml?: (html: string, context: {url: string}) => string}} options
 *        `injectHtml` rewrites document responses (the review SDK tag).
 * @returns {Promise<{origin: string, port: number, target: string, close: () => void}>}
 */
export function startProxy(targetOrigin, { injectHtml } = {}) {
  const target = new URL(targetOrigin);
  if (!LOOPBACK_HOSTS.has(target.hostname)) {
    throw new Error("The review proxy only forwards to loopback origins.");
  }

  const server = http.createServer(async (req, res) => {
    const port = req.socket.localPort;
    const host = String(req.headers.host || "");
    // Same DNS-rebinding discipline as the review server: a request that
    // arrived under a rebound hostname carries it here, and is refused.
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403, { "content-type": "text/plain" });
      return res.end("Forbidden");
    }
    const selfOrigin = `http://${host}`;

    let upstream;
    try {
      upstream = new URL(req.url, target.origin);
    } catch {
      res.writeHead(400, { "content-type": "text/plain" });
      return res.end("Bad request");
    }
    // An absolute-form request line could name any host. This is one app's
    // private origin, never an open proxy.
    if (upstream.origin !== target.origin) {
      res.writeHead(403, { "content-type": "text/plain" });
      return res.end("Forbidden");
    }
    if (upstream.searchParams.has(BUST_PARAM)) upstream.searchParams.delete(BUST_PARAM);

    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (HOP_BY_HOP.has(name)) continue;
      // fetch derives Host from the URL; accept-encoding is forced below so the
      // body we relay is never a decoded body wearing a "gzip" label.
      if (name === "host" || name === "accept-encoding") continue;
      // The review server's per-run secret belongs to the review server alone.
      if (name === "x-human-review-token") continue;
      headers[name] = Array.isArray(value) ? value.join(", ") : String(value);
    }
    headers["accept-encoding"] = "identity";
    // Same-origin requests must still look same-origin to the app, or its own
    // CSRF checks reject the very calls that make the page render.
    if (headers.origin === selfOrigin) headers.origin = target.origin;
    if (headers.referer && headers.referer.startsWith(`${selfOrigin}/`)) {
      headers.referer = target.origin + headers.referer.slice(selfOrigin.length);
    }

    let body;
    if (req.method !== "GET" && req.method !== "HEAD") {
      try {
        body = await readBody(req);
      } catch (err) {
        res.writeHead(413, { "content-type": "text/plain" });
        return res.end(String(err.message || err));
      }
      if (body.length === 0) body = undefined;
    }

    // No timeout: an app may legitimately hold a long-poll or event stream open.
    // The browser going away is what ends the upstream request.
    const abort = new AbortController();
    res.on("close", () => abort.abort());

    let answer;
    try {
      answer = await fetch(upstream, {
        method: req.method,
        headers,
        body,
        redirect: "manual",
        signal: abort.signal,
      });
    } catch (err) {
      if (abort.signal.aborted) return undefined;
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      return res.end(`Could not reach ${target.origin}: ${err.message}`);
    }

    const out = {};
    for (const [name, value] of answer.headers) {
      if (HOP_BY_HOP.has(name)) continue;
      // fetch already decoded the body, so the source's length and encoding
      // describe bytes that no longer exist. Chunked framing replaces them.
      if (name === "content-length" || name === "content-encoding") continue;
      if (name === "set-cookie") continue;
      out[name] = value;
    }
    const cookies = typeof answer.headers.getSetCookie === "function" ? answer.headers.getSetCookie() : [];
    if (cookies.length) out["set-cookie"] = cookies;

    // A redirect back into the app must stay on this origin. Relative keeps it
    // there without the proxy having to know which hostname the browser used.
    const location = answer.headers.get("location");
    if (location) {
      let resolved = null;
      try {
        resolved = new URL(location, upstream);
      } catch {}
      if (resolved && resolved.origin === target.origin) {
        out.location = `${resolved.pathname}${resolved.search}${resolved.hash}`;
      }
    }

    const empty = !answer.body || req.method === "HEAD" || answer.status === 204 || answer.status === 304;
    if (empty) {
      res.writeHead(answer.status, out);
      return res.end();
    }

    if (injectHtml && isHtml(answer.headers.get("content-type")) && wantsDocument(req)) {
      let html;
      try {
        html = await readCapped(answer);
      } catch (err) {
        if (abort.signal.aborted) return undefined;
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
        return res.end(String(err.message || err));
      }
      const buf = Buffer.from(injectHtml(html, { url: upstream.href }), "utf8");
      // The rewritten document must load inside the review chrome's iframe and
      // run the injected cross-origin SDK; the app's framing and script policy
      // headers would veto both. Dropped only on documents we rewrite.
      delete out["x-frame-options"];
      delete out["content-security-policy"];
      delete out["content-security-policy-report-only"];
      // The reviewed document is never cacheable: a reload has to show what the
      // dev server renders now, not what it rendered before the agent's fix.
      res.writeHead(answer.status, { ...out, "content-length": String(buf.length), "cache-control": "no-store" });
      return res.end(buf);
    }

    res.writeHead(answer.status, out);
    Readable.fromWeb(answer.body).pipe(res);
    return undefined;
  });

  // HMR sockets have no review value and a half-open upgrade would hang the
  // request forever. Refuse it and let the app's client retry into the void.
  server.on("upgrade", (req, socket) => socket.destroy());

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        port,
        target: target.origin,
        close() {
          server.closeAllConnections?.();
          server.close();
        },
      });
    });
  });
}
