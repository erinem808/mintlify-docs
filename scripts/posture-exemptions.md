# Terms this check watches for, and is told to allow anyway

Every line below is a term the posture check would otherwise refuse, together with
the reason it is allowed in public documentation. The reason is required. A term
with no reason after the em dash is ignored, which means it is still refused — an
exemption has to say why it exists or it does not count as one.

The check reads the exact shape `` - `term` — reason ``. Anything else on the page
is prose and is not parsed.

## Allowed, with reasons

- `REVELL_API_KEY` — a reader sets this themselves during install. The variable's name is not the secret; its value is, and no value appears in this repository.
- `REVELL_API_URL` — set by the reader during install for self-hosted or non-default endpoints.
- `REVELL_TENANT_ID` — set by the reader during install. Identifies which of their own agents a workspace belongs to.
- `revell_northpoint` — an MCP tool a reader's agent calls by name. It cannot be documented without being named.
- `revell_whiteship` — the second of the two MCP tools exposed before an install completes. Same reason.

## How to add one

In the same change that introduces the term. A pull request that adds a watched
term and its exemption together can be read as one decision. A pull request that
adds the term and leaves the exemption for later cannot.

Write the reason for somebody who does not already know why it is safe. "Needed
for the install" is not a reason. "The reader sets this themselves and the name
is not the secret" is.

## What an exemption is not

It is not a way to document internals that happen to be inconvenient to leave out.
If a term has to be named to explain how something works, that is usually a sign
the explanation has gone a layer deeper than a reader needs.

It is also not permanent. A term exempted because a particular install flow
required it should come back out when that flow changes.
