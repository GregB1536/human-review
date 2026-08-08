import test from "node:test";
import assert from "node:assert/strict";
import { hasSdk, injectSdk, stripSdk } from "../src/html-transform.js";

const PAGE = `<!DOCTYPE html>
<html><head><title>Spec</title></head>
<body>
<h1>Hello</h1>
</body></html>`;

const LOCALHOST_PAGE = `<!DOCTYPE html>
<html><head><title>Spec</title><link rel="stylesheet" href="/_next/app.css"></head>
<body><a href="/wiki/lesson">Lesson</a><img src="./hero.png"><script src="/_next/app.js"></script></body></html>`;

// What an older version injected into a fetched localhost copy. Files saved
// back then must still strip clean today.
const LEGACY_URL_PAGE =
  '<!DOCTYPE html><html><head><script data-eh-route>history.replaceState(null,"","/wiki")</script>' +
  '<base data-eh-sdk href="http://localhost:3000/"><title>Spec</title></head>' +
  '<body><h1>Hello</h1><script data-eh-sdk type="module" src="/sdk.js?key=k"></script></body></html>';

test("injectSdk adds exactly one script before </body>", () => {
  const out = injectSdk(PAGE, "abc123");
  const tags = out.match(/<script[^>]*data-eh-sdk/g) || [];
  assert.equal(tags.length, 1);
  assert.ok(out.indexOf("data-eh-sdk") < out.indexOf("</body>"));
  assert.ok(out.includes('src="/sdk.js?key=abc123"'));
});

test("injecting twice never stacks tags", () => {
  const once = injectSdk(PAGE, "abc123");
  const twice = injectSdk(once, "abc123");
  assert.equal((twice.match(/data-eh-sdk/g) || []).length, 1);
});

test("stripSdk restores the original bytes", () => {
  assert.equal(stripSdk(injectSdk(PAGE, "k")), PAGE);
});

test("a saved file never keeps the injected tag", () => {
  const saved = stripSdk(injectSdk(PAGE, "k"));
  assert.equal(hasSdk(saved), false);
  assert.ok(!saved.includes("sdk.js"));
});

test("fragments without a body still get the script", () => {
  const out = injectSdk("<h1>bare</h1>", "k");
  assert.ok(hasSdk(out));
  assert.equal(stripSdk(out).trim(), "<h1>bare</h1>");
});

test("a page with only </html> gets the script before it", () => {
  const out = injectSdk("<html><h1>x</h1></html>", "k");
  assert.ok(out.indexOf("data-eh-sdk") < out.indexOf("</html>"));
});

test("localhost pages keep their own URLs untouched and get one cross-origin sdk", () => {
  const options = { src: "http://127.0.0.1:4444/sdk.js?key=k&chrome=http%3A%2F%2F127.0.0.1%3A4444" };
  const once = injectSdk(LOCALHOST_PAGE, "k", options);
  const twice = injectSdk(once, "k", options);
  assert.equal((twice.match(/<script[^>]*data-eh-sdk/g) || []).length, 1);
  // The app renders from its own proxy origin now, so its relative URLs are
  // correct as written — rewriting them is the old, broken behaviour.
  assert.ok(twice.includes('href="/_next/app.css"'));
  assert.ok(twice.includes('src="/_next/app.js"'));
  assert.ok(twice.includes('src="./hero.png"'));
  assert.ok(twice.includes('<a href="/wiki/lesson">'));
  assert.ok(twice.includes('src="http://127.0.0.1:4444/sdk.js?key=k&amp;chrome=http%3A%2F%2F127.0.0.1%3A4444"'));
  assert.equal(stripSdk(twice), LOCALHOST_PAGE);
});

test("pages saved by the base-tag era still strip clean", () => {
  const clean = stripSdk(LEGACY_URL_PAGE);
  assert.ok(!clean.includes("data-eh-sdk"));
  assert.ok(!clean.includes("data-eh-route"));
  assert.ok(!clean.includes("<base"));
  assert.ok(clean.includes("<h1>Hello</h1>"));
});

test("a script containing the literal '</body>' does not fool injection", () => {
  const page = '<!DOCTYPE html><html><body><script>const tpl = "</body>";</script><p>x</p></body></html>';
  const out = injectSdk(page, "k");
  assert.ok(out.indexOf("data-eh-sdk") > out.indexOf('"</body>"'), "the tag lands after the script string");
  assert.ok(out.indexOf("data-eh-sdk") < out.lastIndexOf("</body>"), "and before the real close");
  assert.equal(stripSdk(out), page);
});
