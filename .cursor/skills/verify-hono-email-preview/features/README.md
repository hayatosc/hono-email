# hono-email preview verification map

This directory is the maintained source for verifying the preview server a template author runs with `hono-email preview`. Read this index, then the feature file. Launch and doctor steps are in `../SKILL.md`.

## Baseline preconditions

- Repository root, dependencies installed with `bun install`.
- `@hono-email/preview` built so `packages/preview/dist/cli.mjs` exists.
- Server started by this run with `--dir test-emails --host 127.0.0.1 --tailwind on`.
- `PORT` is the port in the ready line (the skill default is 4317).
- Doctor passed: the recorded PID is the node process and `GET /api/templates` includes `Welcome`.

## Driving conventions

- Talk to the preview over HTTP. Do not import `renderTemplate` or start a second server on the same port.
- Template ids are file base names in `packages/preview/test-emails/`.
- Keep `evidence/` after cleanup. Cleanup only kills the recorded PID.

## Proof and skip reporting

- Record the request, the HTTP status, and the resulting body.
- A render proof includes the HTML the preview pane would show.
- If a feature file lists an entry point this run did not drive, say it was not driven. Do not claim it passed because another entry point did.

## Features

| Feature       | File               | What the author does                     |
| ------------- | ------------------ | ---------------------------------------- |
| Template list | `template-list.md` | Sees the templates in the directory      |
| Render email  | `render-email.md`  | Opens a template and sees the email HTML |
| Edit props    | `edit-props.md`    | Changes a prop and sees the new text     |
