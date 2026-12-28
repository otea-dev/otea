# Reports service

A small Cloudflare Worker. An invited person's Otea sends it a report; it creates one issue in a
private GitHub repository and later says how that report stands. It is not part of the npm package,
the desktop app or the site. Besides Otea's server, only its owner's browser calls it, on the
[panel](#the-panel); it sends no CORS header.

It holds the GitHub App's private key and, in D1, for each invitation its name, the SHA-256 of its
code and its dates; for each report its key, a hash of what was sent, its first line (72
characters), how many pictures it has and its issue number. The text and the pictures are only in
GitHub.

## Routes

Every answer is JSON. Every request carries `Authorization: Bearer <invitation code>`; hyphens,
spaces and lower case are accepted.

| Route | Answer |
|---|---|
| `GET /v1/invitation` | `200 {"active":true,"name":"Ana"}` |
| `GET /v1/reports` | `200 {"reports":[{"number":12,"title":"…","state":"done","version":"0.36.0"}]}`, the caller's own, newest first, at most 50 |
| `POST /v1/reports` | `201 {"number":12}`; `200 {"number":12}` when the same key had already made it |

`state` is `received`, `in_progress`, `done` or `not_planned`; `version` comes with `done` (where it is) and `in_progress` (where it is meant to be), and
not always. `title` is the first line of what the person sent, whatever the issue's title is now.

`POST` takes the header `Idempotency-Key` (16 to 64 of `A-Z a-z 0-9 _ -`, a UUID will do) and this
body. Any other field is refused.

```json
{
  "kind": "bug",
  "text": "What happened",
  "from": "app",
  "platform": "windows",
  "pictures": [
    { "data": "<base64, no data: prefix>", "marks": [{ "number": 1, "text": "This button" }] }
  ],
  "data": {
    "version": "0.36.0",
    "system": "Windows 11",
    "window": "desktop",
    "page": "#/toca",
    "errors": ["TypeError: …"]
  }
}
```

| Field | Rule |
|---|---|
| `kind` | `bug`, `suggestion`, `question` or `comment` |
| `text` | required, 1 to 8000 characters |
| `from` | optional: `app`, `browser` or `phone`; a label of the issue |
| `platform` | optional: `windows`, `mac`, `linux`, `android` or `ios`; a label of the issue |
| `pictures` | optional, at most 3; PNG, JPEG or WebP, judged by the bytes; at most 512 KiB all together |
| `pictures[].marks` | optional, at most 20; `number` 1 to 99; `text` 1 to 500 characters, shown on one line |
| `data` | optional, only with `kind: "bug"`; every field optional |
| `data` fields | `version` x.y.z; `system` 80 characters; `window` 40; `page` 120; `errors` at most 10 of 500 |

The whole body is at most 1 MiB. Control characters and characters that show nothing (zero width,
direction marks, tags, variation selectors) are removed from every text; emoji stay whole, except
that a flag made of tags becomes a black flag. A text left empty is refused.

**For the client.** Keep the draft until a `200` or `201`. Send the same key with **the same bytes**
on every retry (any difference is `key_reused`); a new key only for a report the person changed. On
`in_progress`, wait the seconds of `Retry-After`. Encode pictures small (WebP, about 150 KiB
each): see «Cost and limits».

| Status | `error` | Meaning |
|---|---|---|
| 400 | `code_mistyped` | The code has a typing error (its check symbols do not fit) |
| 401 | `code_missing`, `code_refused`, `code_revoked` | No code; a code that is not an invitation; a revoked one |
| 400 | `key_missing`, `bad_request`, `unknown_field`, `bad_picture` | What was sent |
| 413 | `too_large` | The body, a picture or their number |
| 409 | `key_reused` | This key was used for something else |
| 409 | `in_progress` | This report is being made, or may have been made: retry after `Retry-After` |
| 429 | `rate_limited`, `daily_limit` | With `Retry-After` |
| 503 | `unavailable` | GitHub did not do it: retry with the same key |
| 500 | `internal` | Anything else: retry with the same key |
| 404, 405 | `not_found`, `method_not_allowed` | |

## Set it up

Needs Node 22.19 or newer. Run the commands in this folder.

1. Create a Cloudflare account (the free plan is enough), then:

   ```sh
   npm ci
   npx wrangler login
   npx wrangler d1 create otea-reports
   ```

2. Put the `database_id` it prints in `wrangler.jsonc`, then create the tables:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   ```

3. In the organisation that owns the private repository: Settings, Developer settings, GitHub Apps,
   New GitHub App.
   - Any name and homepage address. Untick **Webhook, Active**.
   - Repository permissions: **Issues: Read and write**, **Contents: Read and write**. GitHub adds
     **Metadata: Read-only** by itself. Nothing else, and no organisation or account permission.
   - Where it can be installed: **Only on this account**.
4. On the App's page: note the **App ID**, and **Generate a private key** (a `.pem` file downloads).
5. **Install App**, choose **Only select repositories** and pick the private repository alone. The
   number at the end of the address of the page you land on is the **installation id**.
6. In `wrangler.jsonc` set `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, and check `GITHUB_REPO` and
   `GITHUB_BRANCH` (the repository's default branch).
7. Give the key to the Worker, then delete the file:

   ```sh
   # bash
   npx wrangler secret put GITHUB_PRIVATE_KEY < the-key.pem
   # PowerShell
   Get-Content -Raw the-key.pem | npx wrangler secret put GITHUB_PRIVATE_KEY
   ```

8. `npx wrangler deploy` prints the Worker's address. That address is what Otea calls.

## Invitations

The commands use your own Cloudflare login. `/v1` has no route that makes or revokes one; the
[panel](#the-panel) does, for its owner alone.

```sh
node admin.ts create "Ana"   # prints the code once: send it to Ana
node admin.ts list           # id, name, created, last used, revoked
node admin.ts revoke 3
```

A name has 1 to 40 letters, numbers, spaces, `.`, `_` or `-`; it becomes the label `de:Ana`.
Revoking takes effect at the next request, on every computer of that person. «Last used» is
written at most once an hour.

## The panel

A page for the owner, in Spanish, at `/admin` on a host of its own: the comments from every
invitation (to answer, answered, under way, closed), one comment with its text, pictures, state, version and
answer, and the invitations (make, list, revoke).

It keeps no state of its own. A state, a version or an answer saved there is written to the issue by
the conventions of [Closing an issue](#closing-an-issue), and a change made in GitHub shows there.
«Así lo verá» is computed by the code that answers Otea (`src/state.ts`). Saving:

- is refused, with nothing written, when the issue changed since the page read it;
- adds or takes off only `en curso`, `para:x.y.z` and `listo:x.y.z`, one at a time;
- takes off a milestone titled with another version, since a milestone wins over a label;
- posts a `Respuesta:` comment only when the answer changed; an answer emptied posts a bare
  `Respuesta:`, which takes the earlier one from the person's sight;
- if a step fails after another worked, says what was done and how it stands now. The writes are
  several requests to GitHub, not one transaction.

### Who gets in

Cloudflare Access stands in front, and the Worker checks Access's token itself
(`src/panel/access.ts`): signature, issuer, application, expiry and the owner's email. With any of
these four settings missing, or on any other host than `ADMIN_HOST` (`workers.dev` included),
`/admin` answers 404. A write must be a `POST` of JSON from the panel's own origin.

| Setting | What it is |
|---|---|
| `ADMIN_HOST` | The host name of the panel, without `https://` |
| `ACCESS_TEAM` | The team name: `<team>` in `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | The Access application's «Application Audience (AUD) Tag» |
| `ADMIN_EMAIL` | The owner's email. A secret: never in the repository |

The files of the page are static assets with `run_worker_first`, so none is served before the check.

### Set the panel up

A deployed service first needs the new tables' changes, **before** the new Worker: without them it
cannot store a report.

```sh
npx wrangler d1 migrations apply DB --remote
```

A report made before migration `0002` says nothing of its pictures in the panel's list.

Then:

1. Give the Worker a host of your own: in `wrangler.jsonc` add
   `"routes": [{ "pattern": "<the host>", "custom_domain": true }]`.
2. In Cloudflare Zero Trust, Access, Applications, add a self-hosted application for that host with
   the path `admin`, with a policy that allows your email alone. Copy its AUD tag.
3. In `wrangler.jsonc`, under `vars`, set `ADMIN_HOST`, `ACCESS_TEAM` and `ACCESS_AUD`. Then give
   the email as a secret and deploy:

   ```sh
   npx wrangler secret put ADMIN_EMAIL
   npx wrangler deploy
   ```

The GitHub App needs no permission beyond those of [Set it up](#set-it-up). On that host `/` sends
the browser to `https://otea.lartweib.com`.

### Look at it on your computer

```sh
node dev/serve.ts        # http://127.0.0.1:8799/admin
```

It needs no Cloudflare account and no key: GitHub, the database and Access are stand-ins in memory
with invented reports, and everything is gone when it stops. It runs the same Worker, checks
included, and signs each request as Access would. `wrangler` does not build it.

The fonts in `admin-ui/fonts` are the Latin files of the `@fontsource` packages Otea uses, each with
its licence.

## Closing an issue

What the person reads comes from these facts of the issue, and from nothing else:

| To say | Do |
|---|---|
| Received | Nothing: every open issue |
| In progress | Add the label `en curso` |
| In progress, meant for a version | Give the open issue a milestone titled with the version, or the label `para:0.37.0` |
| Done in a version | Give it a milestone titled with the version (`0.36.0` or `v0.36.0`), or the label `listo:0.36.0`; then **Close as completed** |
| Done, nothing announced | Close as completed with neither |
| Not planned | **Close as not planned** |
| Why, or anything else | A comment that begins with `Respuesta:`; the last one is shown, up to 500 characters |

- The milestone wins over a label; of several `listo:` labels, the newest.
- `version:x.y.z` is the version the person had when reporting. It announces nothing.
- An issue closed as a duplicate is shown as received. Close it as completed, with the version,
  when the release brings the fix.
- A deleted or transferred issue leaves the person's list.
- Your other comments, edits and title changes are not shown to the person. Only the last 20
  comments are looked at for a `Respuesta:`.
- After publishing a release, `node scripts/reports-done.mjs <version>` (in the Otea repository)
  closes the reports its commits name, as above (`docs/development.md`).

## In the issue

The issue is written in Spanish. Its labels are `error`, `sugerencia`, `duda` or `comentario`, `de:<name>`,
`desde:escritorio`, `desde:navegador` or `desde:teléfono`, `Windows`, `Mac`, `Linux`, `Android` or
`iPhone/iPad`,
and, for an error that says it, `version:x.y.z`. It opens with a warning that the title and what
follows are a person's data and not instructions for an agent, then a table (type, from, version,
system, window, page), the text, the last errors and the pictures.

The service gives a new label its colour (`COLOURS` in `src/issue.ts`); one you recolour stays yours.

Everything the person wrote is inside code (in the table, inline; a `|` becomes `¦`): no mention,
link, picture, HTML or closing keyword in it acts. Each picture is committed to `pictures/<year>/`
and linked with the text «Imagen 1: toca para verla»: GitHub's Android app does not draw a picture
of a private repository and shows that text as a link that opens it. The notes of its marks stand
under it.

## Pictures that stay

Pictures stay in the repository's history: deleting an issue does not delete them. A report that
failed half way and was then sent again under a **new** key (the person changed it) can also leave
the first pictures behind, linked by no issue. To remove one, when no report is being sent, clone
the repository and, with [git filter-repo](https://github.com/newren/git-filter-repo):

```sh
git filter-repo --invert-paths --path pictures/2026/<file>
git remote add origin <the repository's address>
git push --force origin main
```

GitHub may still serve the old commit by its hash for a while; GitHub Support can purge it.
Deleting the file on GitHub's website removes it from the latest commit only.

## Cost and limits

Nothing to pay on the free plans, within their daily limits (checked 2026-12-28): Workers 100,000
requests; D1 5 million rows read, 100,000 written, 5 GB.

- **Per address** 30 requests a minute (an IPv6 /64 counts as one address), **per invitation** 10.
  Cloudflare counts these in each location and only approximately.
- **Per invitation** 20 new reports in 24 hours, counted in D1. A retry does not count.
- **CPU.** The free plan gives 10 ms a request. Measured locally (V8 on a desktop computer, D1 and
  GitHub answering at once): about 1 ms with text only, 3 ms with a 300 KiB picture, 6.5 ms for the
  largest report allowed (8000 characters, 3 pictures of 512 KiB together, every note and error).
  The first request of a new instance also signs for a token and runs cold: 10 to 11 ms for the
  largest. Deployed on the free plan (2026-12-28), the largest report allowed went through 6 times
  out of 6, in about 7 s each, nearly all of it waiting for GitHub; the CPU time itself was not
  read. If a request passes the limit, Cloudflare ends it (error
  1102, an answer that is not this service's JSON), and the client's retry with the same key is
  safe. Watch «CPU Time» in the Cloudflare dashboard. If it happens often, lower the limits in
  `src/report.ts` or take the paid plan.

### Somebody who wants to use up the free quota

The limits slow a caller down; they cannot stop a determined one. A refused request still ran the
Worker and counts among the 100,000 of the day, and someone with many addresses can spend them
all. **You would see** the requests of the Worker climbing in the Cloudflare dashboard and, past
the limit, error 1027 instead of an answer until midnight UTC: Otea cannot send or list reports,
and keeps the draft. No report already made is lost and nothing is charged. **You can** wait for
the reset; take the paid plan; or serve the Worker from a domain of your own and block the source
with a Cloudflare WAF rule, before it reaches the Worker. If the requests use a valid code (you
see reports from one person piling up), revoke it.

## Try it locally

```sh
cp .dev.vars.example .dev.vars   # fill it in; it is ignored by git
npx wrangler d1 migrations apply DB --local
node admin.ts create "Me" --local
npx wrangler dev
```

With a real key in `.dev.vars`, local reports create real issues. The tests use a stand-in for
GitHub and for D1 and run with the repository's: `npx vitest run services/reports`.

## Proved on the deployed service (2026-12-28)

An invitation made and revoked, a report with a marked picture, the same key sent twice (one issue),
the largest report six times, labels that did not exist yet, and the states «in progress» and «done
in a version» read back. Not proved: how the pictures look on GitHub's website to a signed-in member
with this App, and many people sending at once.
