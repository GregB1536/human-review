import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "human-review-url-"));
process.env.HUMAN_REVIEW_STATE_DIR = path.join(tmp, "state");

const { start } = await import("../src/server.js");

function request(port, token, { method = "GET", route = "/", body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: route,
        headers: {
          "x-human-review-token": token,
          ...(body ? { "content-type": "application/json" } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, raw }));
      }
    );
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

test("a localhost route is visually editable and returns source-directed feedback", async (t) => {
  const app = http.createServer((req, res) => {
    if (req.url === "/redirect-away") {
      res.writeHead(302, { location: "https://example.com/wiki" });
      return res.end();
    }
    if (req.url === "/api/lots") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{"lots":["a real lot"]}');
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(
      '<!doctype html><html><head><link rel="stylesheet" href="/_next/wiki.css"></head>' +
        '<body><main><h1>Wiki</h1><p data-block="Intro">Original copy</p></main></body></html>'
    );
  });
  const appPort = await listen(app);
  t.after(async () => {
    app.close();
    await once(app, "close");
  });

  const review = await start();
  t.after(() => review.dispose());
  const target = `http://localhost:${appPort}/wiki`;

  const opened = await request(review.port, review.token, {
    method: "POST",
    route: "/api/session",
    body: { target },
  });
  assert.equal(opened.status, 200, opened.raw);
  const { key, sessionId, artifactToken } = JSON.parse(opened.raw);

  const state = await request(review.port, review.token, { route: `/api/page/${key}` });
  const page = JSON.parse(state.raw);
  assert.equal(page.kind, "url");
  assert.equal(page.url, target);
  assert.equal(page.file, target, "the legacy file field still names the reviewed target");
  assert.equal(page.feedbackOnly, true);
  assert.equal(page.canRevert, false);

  // The app renders from its own private proxy origin, never as a copy.
  assert.match(page.artifactOrigin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const proxyPort = new URL(page.artifactOrigin).port;
  assert.notEqual(proxyPort, String(review.port), "the app must not share the review server's port");
  assert.notEqual(proxyPort, String(appPort), "the proxy is not the app itself");
  assert.equal(page.artifactUrl, `${page.artifactOrigin}/wiki`);

  // The legacy artifact route hands the browser over to the proxy.
  const artifact = await request(review.port, review.token, { route: `/artifact/${artifactToken}/${key}/index.html` });
  assert.equal(artifact.status, 302);

  // A shell opened under the localhost spelling is pinned to 127.0.0.1 —
  // the proxied SDK addresses the chrome window by that exact origin.
  const shell = await request(review.port, review.token, {
    route: "/s/whatever",
    headers: { host: `localhost:${review.port}` },
  });
  assert.equal(shell.status, 302);
  assert.equal(shell.headers.location, `http://127.0.0.1:${review.port}/s/whatever`);

  // The proxied document is the app's own HTML plus exactly one SDK tag.
  const document = await request(Number(proxyPort), "", {
    route: "/wiki?__hr=123",
    headers: { accept: "text/html", "sec-fetch-dest": "iframe" },
  });
  assert.equal(document.status, 200, document.raw);
  assert.match(document.raw, /<h1>Wiki<\/h1>/);
  assert.doesNotMatch(document.raw, /<base/);
  assert.match(document.raw, /href="\/_next\/wiki\.css"/, "the app's relative URLs stay untouched");
  assert.doesNotMatch(document.raw, /data-eh-route/);
  assert.match(
    document.raw,
    new RegExp(`src="http://127\\.0\\.0\\.1:${review.port}/sdk\\.js\\?key=${key}&amp;chrome=`)
  );

  // The app's own API answers through the proxy — the exact call that used to
  // die on the review server's token guard.
  const api = await request(Number(proxyPort), "", { route: "/api/lots" });
  assert.equal(api.status, 200);
  assert.match(api.raw, /a real lot/);
  assert.doesNotMatch(api.raw, /token/);

  const save = await request(review.port, review.token, {
    method: "POST",
    route: `/api/page/${key}/save`,
    body: { html: "<p>Do not write this response into Next.js</p>" },
  });
  assert.equal(save.status, 400);
  assert.match(JSON.parse(save.raw).error, /app source/);

  await request(review.port, review.token, {
    method: "POST",
    route: `/api/page/${key}/edit`,
    body: { label: "Intro", kind: "edited", before: "Original copy", after: "Clearer copy" },
  });
  await request(review.port, review.token, {
    method: "POST",
    route: `/api/page/${key}/edit`,
    body: { label: "Old card", kind: "deleted", before: "Old card", after: "" },
  });
  await request(review.port, review.token, {
    method: "POST",
    route: `/api/page/${key}/send`,
    body: { sessionId, note: "Keep the rest of the layout." },
  });

  const polled = await request(review.port, review.token, {
    route: `/api/poll?target=${encodeURIComponent(target)}`,
  });
  const batch = JSON.parse(polled.raw);
  assert.equal(batch.status, "feedback");
  assert.equal(batch.pages[0].kind, "url");
  assert.equal(batch.pages[0].url, target);
  assert.equal(batch.pages[0].file, target);
  assert.deepEqual(
    batch.pages[0].edits.map(({ kind, after }) => [kind, after]),
    [
      ["edited", "Clearer copy"],
      ["deleted", ""],
    ]
  );
  assert.match(batch.next_step, /Find the matching project source/);

  const redirect = await request(review.port, review.token, {
    method: "POST",
    route: "/api/session",
    body: { target: `http://localhost:${appPort}/redirect-away` },
  });
  assert.equal(redirect.status, 500);
  assert.match(JSON.parse(redirect.raw).error, /limited to localhost/);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
