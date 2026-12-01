import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "human-review-smoke-"));
process.env.HUMAN_REVIEW_STATE_DIR = stateDir; // isolates the in-process server leg too
const env = { ...process.env };
test.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

// src/cli.js is a script (it runs on load), so the real entrypoint is exercised
// by executing it. Nothing is mocked: the full module graph loads for real.
const run = (...args) => spawnSync(process.execPath, ["src/cli.js", ...args], { cwd: root, env, encoding: "utf8", timeout: 20000 });

test("entrypoint loads its whole import graph and prints help", () => {
  const r = run("--help");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^human-review ${pkg.version.replace(/\./g, "\\.")}`));
  assert.match(r.stdout, /human-review poll <target>/);
  assert.equal(r.stderr, "");
});

test("entrypoint reports the package.json version", () => {
  const r = run("--version");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), pkg.version);
});

test("package bin points at the entrypoint and the server module initializes", async () => {
  assert.equal(pkg.bin["human-review"], "src/cli.js");
  assert.ok(fs.existsSync(path.join(root, pkg.bin["human-review"])));
  const server = await import("../src/server.js");
  assert.equal(typeof server.createServer, "function");
  assert.equal(typeof server.start, "function");
  const app = server.createServer();
  try {
    assert.equal(typeof app.server.listen, "function");
    assert.ok(app.token, "server generates a per-run token");
  } finally {
    app.dispose();
  }
});
