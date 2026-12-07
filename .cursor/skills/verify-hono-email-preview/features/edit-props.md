# Edit props

The author changes a template prop in the form and the preview shows the new value.

## Sub-features

- `read-schema`: `GET /api/templates/Welcome/props` describes `name`, `appName`, and `trialDays`.
- `render-override`: posting `{"props":{"name":"Ada"}}` returns HTML containing `Welcome aboard, Ada`.

## How to get to it (user POV)

- Open Welcome, edit the Name field, and look at the preview pane.
- `GET /api/templates/Welcome/props`, then `POST /api/templates/Welcome/render`.

## Driving it with HTTP

Preconditions: server ready, doctor passed.

- Read the form schema: `curl --silent --show-error --fail "http://127.0.0.1:${PORT}/api/templates/Welcome/props"`. The JSON includes a `name` field whose default is `Taro`.
- Render with a new name: `curl --silent --show-error --fail -H 'content-type: application/json' -d '{"props":{"name":"Ada"}}' "http://127.0.0.1:${PORT}/api/templates/Welcome/render"`. The `html` string contains `Welcome aboard, Ada` and does not contain `Welcome aboard, Taro`.

## Gotchas

- The default render still says `Taro`. A proof of editing must send a different `name` and check that the old phrase is gone.
- Unknown props are not a reason to skip the schema check. If `name` disappears from the schema, this journey fails.
