# Human Review

Edit HTML and Markdown files directly, leave comments like a Google Doc, and send all your feedback to your AI agent at once.

[Read the full launch post](https://creatoreconomy.so/p/use-my-human-review-skill-to-edit-html-markdown-visually)

https://github.com/user-attachments/assets/7cab09c9-eaa0-4e8b-984d-2925e810b5c2

## Problem

Giving AI feedback on files in chat is painful.

Sometimes you want to change one sentence yourself. Instead, you end up typing:

> In the third paragraph, change X to Y. Cut the third card because it repeats the first one. Also rewrite the CTA.

Then the agent changes the file and you have to check whether it understood every instruction. This gets even harder when you’re reviewing a long plan, Markdown document, landing page, or multi-page website.

## How to install /human-review

The easiest way to install the skill is to paste this into ChatGPT, Claude Code, Codex, or your favorite coding agent:

```text
Install the /human-review skill globally from https://github.com/petergyang/human-review
```

You can also install it with `npx`:

```sh
npx -y human-review setup --global
```

## How to use /human-review

![Human Review visual editor](assets/human-review.png)

Open an HTML or Markdown file:

```text
/human-review (your file)
```

Review a page running on localhost:

```text
/human-review (localhost URL)
```

Human Review opens the file in your browser. Make direct edits, leave comments, and click Send. Your agent receives all your feedback in one batch, updates the source, and refreshes the page for another review.

In Claude Code, the agent waits in the background and picks up your feedback the moment you hit Send. In Codex and other agents, it waits during its turn; if the turn already ended, send a message and it picks the feedback up. Closing the tab or clicking End review releases the agent either way. Feedback you never sent is kept, and the next time you open that page you can restore or discard it.

Note: For HTML files, direct edits and resizes save automatically, so closing the tab doesn't undo them — Discard on your next open, or Revert all during the review, puts the file back. For Markdown and localhost pages, click Send so your agent can apply them to the source.

## Local run and health check

Run from a checkout of this repo. Every command below was run from a clean shell on Node 22; the state directory is a throwaway one so your real `~/.human-review` is untouched.

**Prerequisites:** Node.js 20 or newer (`engines` in `package.json`), and `npm ci` once to install the two dependencies (`marked`, plus `jsdom` for tests). There is no build step and no Makefile.

```sh
npm ci
node src/cli.js --version        # prints 0.8.2 (the package.json version)
```

**Start.** `human-review <file>` starts the local server in the background if it is not running, then opens the review page in your browser. The port is chosen by the OS on each start unless you set `HUMAN_REVIEW_PORT`; it is recorded in `server.json` inside the state directory (`~/.human-review` by default, override with `HUMAN_REVIEW_STATE_DIR`).

```sh
export HUMAN_REVIEW_STATE_DIR="$(mktemp -d)"          # optional: keeps this run out of ~/.human-review
printf '# Demo\n\nhello\n' > "$HUMAN_REVIEW_STATE_DIR/demo.md"
node src/cli.js "$HUMAN_REVIEW_STATE_DIR/demo.md"
```

Expected output (the port differs per run; the browser tab opens on the URL):

```text
Reviewing demo.md
http://127.0.0.1:64255/s/s_e1a592ad3c24

Waiting for feedback? Run this in the background; it exits when the user hits Send:
  human-review poll /private/.../demo.md
```

To start only the server, without opening a browser: `node src/server-entry.js &` (add `HUMAN_REVIEW_PORT=47821` for a fixed port). It binds to `127.0.0.1` only and exits by itself after 45 idle minutes (`HUMAN_REVIEW_IDLE_MS` overrides).

**Health check** (exit 0 when the server is up, 22 or 7 when it is not):

```sh
curl -sf "http://127.0.0.1:$(node -p "JSON.parse(require('fs').readFileSync(process.env.HUMAN_REVIEW_STATE_DIR+'/server.json')).port")/health"
```

```text
{"ok":true,"pid":28583,"protocol":10}
```

Without a server, the CLI reads the saved state instead and still exits 0, reporting `"server_running": false`. With one it reports `"server_running": true`:

```sh
node src/cli.js status "$HUMAN_REVIEW_STATE_DIR/demo.md"    # "status": "idle", "feedback_waiting": false
```

**Stop** the server with `kill <pid>` (the `pid` in `server.json` and in the health reply).

**Tests:**

```sh
npm test        # node --test --test-force-exit --test-timeout=60000
```

Expected: exit 0, ending with `# tests 135`, `# pass 135`, `# fail 0` (about 7 seconds). The count grows as tests are added; `# fail 0` is the check.

## Operator quickstart: feedback states and recovery

Human Review has no job queue module. The thing that queues is a **feedback batch**: when the user hits Send, the server stores one batch per reviewed target, and it stays stored until an agent acknowledges it. "The queue" below means those pending batches. Everything is in `state.json` inside the state directory (`~/.human-review`, or `$HUMAN_REVIEW_STATE_DIR`), with the running server's port, pid and token in `server.json` beside it. Every command here was run against a throwaway `HUMAN_REVIEW_STATE_DIR`; none of them needs, or should get, a hand-edit of your real `state.json`.

### 1. Quickstart: inspect

```sh
human-review status <file-or-localhost-url>     # instant, never blocks, never starts a server
```

It prints JSON and exits 0 whether or not a server is running (from a checkout: `node src/cli.js status <target>`).

```text
{ "status": "feedback-waiting", "feedback_waiting": true, "agent_listening": false,
  "review_open": false, "server_running": true, "unsent": { "comments": 1, "edits": 0 } }
```

`review_open` appears only when the server answered. With no server it reads `state.json` directly and prints `"server_running": false` and no `review_open`. Health of the server itself: see "Local run and health check" above.

### 2. States

`status` reports the batch state; the browser shows the agent state. Both come from `src/server.js`.

| Where | Value | Meaning |
| --- | --- | --- |
| `status` | `idle` | No stored batch for this target. |
| `status` | `feedback-waiting` | A batch was sent and no agent has acknowledged it. It survives a server restart (it lives in `state.json`). It stays `feedback-waiting` after an agent has taken it, until `--ack`. |
| `status` | `agent_listening` true/false | A `poll` is currently blocked on this target. |
| `status` | `unsent.comments` / `unsent.edits` | Feedback on the page that has not been sent yet. Kept on disk, not part of any batch. |
| agent (browser) | `idle` | No batch, no poll. |
| agent (browser) | `listening` | A poll is waiting and there is no batch. |
| agent (browser) | `stranded` | A batch is stored but nothing took it and nothing is polling. Needs recovery 1 below. |
| agent (browser) | `working` | The batch was handed to an agent and is not acked yet. |
| agent (browser) | `queued` | The user sent again while the agent was still working; the second batch ships on the agent's next poll. Nothing to do. |

What `poll` prints, by its `status` field:

| `poll` status | Meaning | What to do |
| --- | --- | --- |
| `feedback` | A batch: apply it, then poll again with `--ack`. | Normal. |
| `timeout` | Only with `--timeout`, or after 12 hours of an open wait. Nothing arrived. | Run the same poll again, or `status`. |
| `closed` | The review ended. `reason` is `ended` (End review), `window_closed` (tab closed, or no connection for 30 minutes), or `no_review_open` (no tab opened within 10 seconds). Unsent items are kept. | Stop polling. Reopen the target to continue. |
| `superseded` | A newer poll for the same target took over. | Stop; do not poll again from this task. |

### 3. Recovery

Do not delete `state.json` or `server.json`: that destroys the pending batches. Unsent comments, saved edits and batches untouched for 30 days are pruned automatically.

1. **`stranded` or `feedback-waiting` and nobody polling** (agent turn ended before the user hit Send): run `human-review poll <target>`. Pending feedback is delivered first, immediately. Verified: it printed the batch with `"status": "feedback"`.
2. **Agent took the batch but died before acking** (`working`, or `feedback-waiting` that never clears): run `human-review poll <target>` again. The same batch is handed over again; apply it, then run `human-review poll <target> --ack`, which clears the batch and waits for the next one. Verified: after the `--ack` poll, `status` read `idle`.
3. **Server dead or wedged**: `kill <pid>` (pid from `server.json`; `kill -9` if it ignores that). The next `poll` or open starts a new server by itself, and the stored batch is still there. A stale `server.lock` from a dead pid is cleared by the server on start. Verified: after `kill -9`, `status` still read `feedback-waiting` with `"server_running": false`, and the next `poll` ran on a new pid.
4. **Review closed with unsent feedback** (`closed`, unsent counts above 0): the items are kept. Open the same target again; the page offers to restore or discard them. Discarding is the user's click in the browser; there is no CLI command for it.
5. **A poll that hangs open on a target nobody is reviewing**: it ends itself with `closed` / `no_review_open` after 10 seconds. Verified with `HUMAN_REVIEW_NO_REVIEW_GRACE_MS=1000`.

### 4. Smoke test

```sh
npm test
```

Result when this section was written: exit 0, `# tests 135`, `# pass 135`, `# fail 0`.

## What this skill lets you do

- **Edit text directly and tweak basic formatting** (e.g., bold, italic).
- **Make bulleted and numbered lists** — type `- ` or `1. ` at the start of a line, or press ⌘⇧8 / ⌘⇧7. Tab and Shift+Tab indent and outdent.
- **Add links** — select text and press ⌘K. ⌘K inside an existing link edits or removes it.
- **Resize images** by dragging their corner, and **move images** by dragging them to a new spot.
- **Rearrange the page** — hover any block and drag the handle on its left edge to move the whole block somewhere else.
- **Paste images** from your clipboard — file reviews save them beside the document; localhost reviews stage them for the agent to place in the app source.
- **Select a phrase and leave a comment** anchored to the exact text.
- **Comment on an image, chart, or section** by clicking the element.
- **Remove elements** without explaining the deletion in chat. Deletes and moves come with an Undo.
- **Edit a comment** after writing it, even one already sent — a reworded comment reaches the agent with the next Send.
- **Command-click links** to review multiple pages without losing your feedback.
- **Send every edit and comment at once** instead of writing a long chat message.

I use Human Review to edit AI-generated plans, update landing pages, review localhost apps, and remove the extra copy AI likes to add to UX.

## What’s inside

- [`cli.js`](src/cli.js) contains the `human-review`, `poll`, `status`, and `setup` commands.
- [`server.js`](src/server.js) runs the local review session.
- [`sdk.js`](src/sdk.js) handles editing, comments, highlights, and feedback.
- [`chrome-client.js`](src/chrome-client.js) contains the visual review interface.
- [`markdown.js`](src/markdown.js) renders Markdown files for review.
- [`SKILL.md`](src/SKILL.md) teaches Claude Code, Codex, and other agents how to use Human Review.

Everything runs on your computer. Human Review doesn’t require an account, cloud service, database, or API key.

## Want more great AI skills?

Check out [Behind the Craft](https://behindthecraft.com), my personal AI system with over a dozen other quality skills and courses.

Subscribe to my [YouTube channel](https://www.youtube.com/@PeterYangYT?sub_confirmation=1) and [newsletter](https://creatoreconomy.so) for practical AI tutorials and interviews.

## Folder map

Folder map — one row per top-level folder. A new folder gets a row here in the same commit; the "What does not" column says where the wrong kind of file goes instead.

| Folder | What belongs there | What does not |
| --- | --- | --- |
| `.github/` | GitHub Actions workflows for publishing and testing the package. | Application code or tests, which go in src/ and test/. |
| `assets/` | Images used by the README such as the logo. | Spec screenshots, which go in spec-assets/. |
| `design-ref/` | Visual design reference page (Redline) and its notes. | Runtime source code, which goes in src/. |
| `spec-assets/` | Screenshots of the main action and value screens used by the spec. | README logo images, which go in assets/. |
| `src/` | Node source: server, Chrome client and session modules, anchor text logic and the skill file. | Test files, which go in test/. |
| `test/` | The JavaScript test files for the source modules. | Production code, which goes in src/. |

## License

MIT
