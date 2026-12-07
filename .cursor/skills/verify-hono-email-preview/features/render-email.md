# Render email

The author opens a template and sees the rendered email, including the default prop values from `previewProps`.

## Sub-features

- `render-defaults`: `POST /api/templates/Welcome/render` with `{"props":{"name":"Taro"}}` returns HTML containing `Welcome aboard, Taro`.

## How to get to it (user POV)

- Select Welcome in the preview sidebar. The pane shows the rendered message. The API name is `Welcome`.
- Call `POST /api/templates/Welcome/render`.

## Driving it with HTTP

Preconditions: server ready, doctor passed, `Welcome` is in the template list.

- Render Welcome: `PORT=4317 .cursor/skills/verify-hono-email-preview/scripts/drive-render.sh`.
- The script records `evidence/templates.json`, `evidence/render-welcome.json`, `evidence/render-welcome.html`, and `evidence/drive.log`.
- Pass means HTTP 200 and `render-welcome.html` contains `Welcome aboard, Taro`.

## Gotchas

- Missing required props return HTTP 400 with `{ "error" }`. `welcome` supplies defaults, so `{"props":{"name":"Taro"}}` is enough.
- `--tailwind off` fails this journey with HTTP 500 and `<Tailwind> requires a build artifact`. The sample templates need `--tailwind on`.
- A 404 `Template not found` means the name does not match a file base name.
