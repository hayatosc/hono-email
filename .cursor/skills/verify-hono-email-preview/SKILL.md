---
name: verify-hono-email-preview
description: 'Drive the hono-email preview CLI the way a template author does: start `hono-email preview`, list templates, and render one. Use when changing packages/preview, the preview client, or template discovery.'
---

# Verify hono-email preview

The user-facing surface is the `@hono-email/preview` CLI (`hono-email preview`). It serves a browser UI and a JSON API. The library render API is a second surface; this skill does not drive it.

Two preview processes can run at once when they use different ports. They read the same template directory and do not share writable state. Do not drive a preview server this run did not start.

## Launch

From the repository root, with dependencies installed (`bun install`):

```bash
bun run --filter @hono-email/preview build
mkdir -p .cursor/skills/verify-hono-email-preview/run
PORT=4317
cd packages/preview
node ./dist/cli.mjs preview --dir test-emails --host 127.0.0.1 --port "$PORT" --tailwind on
```

Run that `node` command in the background. Ready means stdout contains:

```text
hono-email preview ready → http://127.0.0.1:4317
```

Record the node PID in `.cursor/skills/verify-hono-email-preview/run/preview.pid`. When the process is started directly, that PID is the pane PID. Do not record a tmux wrapper whose command line merely contains the node command.

`--tailwind on` is required for `packages/preview/test-emails`. Those templates use `<Tailwind>` without an explicit artifact. `--tailwind off` returns HTTP 500: `<Tailwind> requires a build artifact`.

If port 4317 is taken, pick another free port and use it everywhere below. Do not reuse a port owned by another process.

## Doctor

Read-only. Run this before driving whenever the server looks wrong.

```bash
PORT=4317
pid=$(cat .cursor/skills/verify-hono-email-preview/run/preview.pid)
ps -p "$pid" -o pid=,cmd=
curl --silent --show-error --fail "http://127.0.0.1:${PORT}/api/templates"
```

Worth driving only when the PID's command is `node ./dist/cli.mjs preview` (not the shell or tmux line that contains that text) and the curl prints a JSON array that includes `{"name":"Welcome"}`. Template names are the file base name in PascalCase: `welcome.tsx` is `Welcome`, `order-confirmation.tsx` is `OrderConfirmation`.

## Drive

HTTP against the preview API. Do not call `renderTemplate` or other internals.

Template names are the PascalCase file base name (`welcome.tsx` → `Welcome`).

List:

```bash
curl --silent --show-error --fail "http://127.0.0.1:${PORT}/api/templates"
```

Render `Welcome` with its default props (`name` defaults to `Taro`):

```bash
curl --silent --show-error --fail \
  -H 'content-type: application/json' \
  -d '{"props":{"name":"Taro"}}' \
  "http://127.0.0.1:${PORT}/api/templates/Welcome/render"
```

The same call is `scripts/drive-render.sh` in this skill. It writes the evidence files named below.

## Evidence

Write proof under `.cursor/skills/verify-hono-email-preview/evidence/` (gitignored). Cleanup must not delete that directory.

For the render drive, keep:

- `templates.json` — the list response
- `render-welcome.json` — the render response
- `render-welcome.html` — the `html` field
- `drive.log` — the curl commands and HTTP status codes

A passing render contains `Welcome aboard, Taro` in the HTML and returns HTTP 200. That is the email body the author sees in the preview pane, not a test-only endpoint.

## Cleanup

Kill only the PID in `run/preview.pid`. Do not kill by process name.

```bash
pid=$(cat .cursor/skills/verify-hono-email-preview/run/preview.pid)
kill "$pid"
wait "$pid" 2>/dev/null || true
rm -f .cursor/skills/verify-hono-email-preview/run/preview.pid
```

Leave `evidence/` in place.

## Helpers

`scripts/drive-render.sh` performs the list and render drive. From the repository root, with the server already ready:

```bash
PORT=4317 .cursor/skills/verify-hono-email-preview/scripts/drive-render.sh
```

It exits non-zero when `Welcome` is missing or the HTML does not contain `Welcome aboard, Taro`.
