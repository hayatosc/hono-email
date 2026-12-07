# Template list

The author sees every email template in the directory they passed to `hono-email preview`.

## Sub-features

- `list-names`: `GET /api/templates` returns one `{ "name" }` object per template file. Names are PascalCase file base names.

## How to get to it (user POV)

- Run `hono-email preview --dir test-emails`. The browser UI loads `/` and requests `/api/templates`.
- Call `GET /api/templates` directly.

## Driving it with HTTP

Preconditions: server ready, doctor passed, `PORT` set.

- Open the template list: `curl --silent --show-error --fail "http://127.0.0.1:${PORT}/api/templates"`. The body is a JSON array and includes `{"name":"Welcome"}` and `{"name":"OrderConfirmation"}`.

## Gotchas

- `welcome.tsx` is `Welcome`, not `welcome` and not the function name `WelcomeEmail`. `order-confirmation.tsx` is `OrderConfirmation`.
- An empty template directory returns `[]`. That is a successful list, not a failed server.
