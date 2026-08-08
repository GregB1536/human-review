import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { startProxy } from "../src/local-proxy.js";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function request(port, { method = "GET", route = "/", body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: route, headers }, (res) => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        raw += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, raw }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

/** An app that echoes enough of the request to assert on what the proxy sent. */
function echoApp() {
  return http.createServer(async (req, res) => {
    if (req.url === "/page" || req.url?.startsWith("/page?")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-frame-options": "DENY",
        "content-security-policy": "script-src 'self'",
        "set-cookie": "sid=1; Path=/",
      });
      return res.end(`<!doctype html><html><body><h1>${req.url}</h1></body></html>`);
    }
    if (req.url === "/fragment") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end("<section>fragment</section>");
    }
    if (req.url === "/bounce") {
      res.writeHead(302, { location: `http://127.0.0.1:${req.socket.localPort}/page` });
      return res.end();
    }
    if (req.url === "/bounce-out") {
      res.writeHead(302, { location: "https://example.com/" });
      return res.end();
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(
      JSON.stringify({
        method: req.method,
        url: req.url,
        body: Buffer.concat(chunks).toString("utf8"),
        token: req.headers["x-human-review-token"] || null,
        origin: req.headers.origin || null,
        referer: req.headers.referer || null,
        host: req.headers.host,
      })
    );
  });
}

test("the proxy is one app's origin: forwards faithfully, injects documents only", async (t) => {
  const app = echoApp();
  const appPort = await listen(app);
  t.after(async () => {
    app.close();
    await once(app, "close");
  });

  const proxy = await startProxy(`http://127.0.0.1:${appPort}`, {
    injectHtml: (html) => html.replace("</body>", '<script data-eh-sdk type="module" src="x"></script></body>'),
  });
  t.after(() => proxy.close());

  // A document navigation gets the SDK; the app's own headers that would veto
  // framing or the injected script are dropped, its cookie survives.
  const doc = await request(proxy.port, { route: "/page?__hr=999", headers: { "sec-fetch-dest": "iframe", accept: "text/html" } });
  assert.equal(doc.status, 200);
  assert.match(doc.raw, /<h1>\/page<\/h1>/, "the cache-buster never reaches the app");
  assert.match(doc.raw, /data-eh-sdk/);
  assert.equal(doc.headers["x-frame-options"], undefined);
  assert.equal(doc.headers["content-security-policy"], undefined);
  assert.match(String(doc.headers["set-cookie"]), /sid=1/);
  assert.equal(doc.headers["cache-control"], "no-store");

  // An HTML fragment the app's own code fetches comes back byte-identical.
  const fragment = await request(proxy.port, { route: "/fragment", headers: { "sec-fetch-dest": "empty", accept: "*/*" } });
  assert.equal(fragment.raw, "<section>fragment</section>");

  // API traffic passes through untouched — with the review token stripped and
  // the browser's proxy-origin Origin translated to the app's own.
  const api = await request(proxy.port, {
    method: "POST",
    route: "/api/echo?q=1",
    body: '{"n":1}',
    headers: {
      "content-type": "application/json",
      "x-human-review-token": "secret",
      origin: `http://127.0.0.1:${proxy.port}`,
      referer: `http://127.0.0.1:${proxy.port}/page`,
    },
  });
  const echoed = JSON.parse(api.raw);
  assert.equal(echoed.method, "POST");
  assert.equal(echoed.url, "/api/echo?q=1");
  assert.equal(echoed.body, '{"n":1}');
  assert.equal(echoed.token, null, "the review token must never reach the app");
  assert.equal(echoed.origin, `http://127.0.0.1:${appPort}`);
  assert.equal(echoed.referer, `http://127.0.0.1:${appPort}/page`);
  assert.equal(echoed.host, `127.0.0.1:${appPort}`);

  // A redirect inside the app stays on the proxy origin, relative.
  const bounce = await request(proxy.port, { route: "/bounce" });
  assert.equal(bounce.status, 302);
  assert.equal(bounce.headers.location, "/page");

  // A redirect out of the app is left alone for the browser to refuse or follow.
  const out = await request(proxy.port, { route: "/bounce-out" });
  assert.equal(out.headers.location, "https://example.com/");

  // DNS-rebinding: a request that arrived under any other hostname is refused.
  const rebound = await request(proxy.port, { route: "/page", headers: { host: `evil.example:${proxy.port}` } });
  assert.equal(rebound.status, 403);

  // Absolute-form request lines cannot turn this into an open proxy.
  const open = await request(proxy.port, { route: "https://example.com/steal" });
  assert.equal(open.status, 403);
});

test("the proxy refuses non-loopback targets", () => {
  assert.throws(() => startProxy("https://example.com"), /loopback/);
});
