---
'hono-email': patch
---

Scan HTML with the shared tokenizer during normalization, pretty-printing, six-digit hex expansion, strict validation, and hono/css inlining. Quoted attributes and literal less-than signs stay intact, a generated head style moves only when it has a closing tag, and three-digit hex colors inside Outlook conditional comments expand to six digits. hono/css style blocks stay ahead of runtime CSS.
