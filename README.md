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

## License

MIT
