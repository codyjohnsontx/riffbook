# Riffbook

An installable web app for storing, converting and playing tablature. This repository holds an ASP.NET Core API (`api/`) and a React front end (`web/`). The API has its database layer, sign-in and the tab library, and the front end is an empty skeleton for now.

## Requirements

- .NET SDK 11.0.101 or a later 11.0 feature band (see `global.json`)
- Node.js 26 (see `web/.nvmrc`)
- PostgreSQL 18, for the API's database and integration tests

## API

From the repository root:

```sh
dotnet build
dotnet test
dotnet run --project api/src/Riffbook.Api
```

The API listens on http://localhost:5010. `GET /health` returns `{"status":"ok"}`.

### Database

The API reads its Postgres connection string from the `ConnectionStrings__Riffbook` environment variable. Keep it out of the repository. With the variable set, create or update the tables:

```sh
dotnet tool restore
dotnet ef database update --project api/src/Riffbook.Api
```

Or set `MigrateOnStart` to `true`, and the API creates or updates the tables itself before it answers requests. If several copies start at the same time, one applies every pending migration while the others wait. The same update checks the stored [session keys](#session-keys).

After changing the model, add a migration with `dotnet ef migrations add <Name> --project api/src/Riffbook.Api --output-dir Data/Migrations`.

The integration tests in `dotnet test` need a running Postgres server and fail without one. They read `PGHOST` (required), `PGPORT` (default 5432), `PGUSER` (default `postgres`) and `PGPASSWORD`. That user must be allowed to create databases: each test class creates its own database and drops it afterwards. For a throwaway local server:

```sh
docker run --rm -d --name riffbook-db -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:5433:5432 postgres:18
until docker exec riffbook-db pg_isready -h localhost -U postgres; do sleep 1; done
PGHOST=127.0.0.1 PGPORT=5433 dotnet test
docker stop riffbook-db
```

### Sign-in

People sign in with Google. The API reads these environment variables; keep the values out of the repository.

| Name | Meaning |
|---|---|
| `Authentication__Google__ClientId`, `Authentication__Google__ClientSecret` | The Google OAuth client. Until both are set the API runs, but nobody can sign in. |
| `OwnerEmail` | Added to the allow list at the next sign-in attempt in `AllowList` mode. |
| `SignUpMode` | `AllowList` (default) admits only Google accounts whose verified email is in the `AllowedUser` table. `Open` admits anyone. |
| `SessionKeyCertificate` | The certificate that encrypts the session keys. Required outside development; see [Session keys](#session-keys). |
| `SessionKeyOldCertificates` | Earlier certificates, separated by spaces, while keys encrypted with them are still in use. |
| `PublicHost` | The host name people open Riffbook at, without `https://`. Needed when the API runs behind the Worker; see [Deploying](#deploying). |

The callback path to register with Google is `/api/auth/signin-google`. State-changing requests must carry an `X-Riffbook` header.

In `AllowList` mode the API checks the list on every signed-in request. To end someone's access, delete their row from `AllowedUser`: their next request answers `401` and clears their cookie. Compare in lower case, because the list ignores case:

```sql
DELETE FROM "AllowedUser" WHERE lower("Email") = lower('someone@example.com');
```

The email in `OwnerEmail` is added again at the next sign-in attempt, so change that setting before removing the owner. If the database cannot be reached, signed-in requests fail and people keep their sessions.

### Session keys

The keys that protect the session cookie are stored in the database, encrypted with a certificate that is not. Outside development the API does not start if the certificate is missing, unreadable or expired. In development it is optional, and without it the keys are stored unencrypted.

Make a certificate with OpenSSL. This writes it and its private key to one file, as the single line that `SessionKeyCertificate` takes:

```sh
(umask 077 && openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=Riffbook session keys" \
  -keyout - -out - | openssl base64 -A > ~/riffbook-session-key-certificate.txt)
```

Keep the line in a password manager, apart from the database and its backups, and then delete the file. Never commit it. The certificate is valid for ten years. Print its last day with:

```sh
openssl base64 -d -A -in ~/riffbook-session-key-certificate.txt | openssl x509 -noout -enddate
```

With a certificate set, the API ignores keys stored without encryption and makes a new one, so sessions made with them end. With `MigrateOnStart` it also deletes them, and it does not start if a stored key that has not expired needs a certificate it was not given.

**To replace the certificate**, make a new one, move the current value to `SessionKeyOldCertificates` and put the new value in `SessionKeyCertificate`. Everyone stays signed in. The current key stays in use until it expires, at most 90 days after it was made, and a session can last 14 days longer, so remove the old value after four months.

**If the certificate is lost**, the stored keys cannot be read and the API does not start with a new one. No tabs or accounts are lost. Set the new certificate, delete the keys and restart the API. Everyone has to sign in again:

```sql
DELETE FROM "DataProtectionKey";
```

**If the certificate may have leaked**, do the same with a new certificate, and leave `SessionKeyOldCertificates` empty.

### Library

Each person sees only their own tabs. Someone else's tab answers `404`, the same as one that does not exist.

| Route | Request | Answer |
|---|---|---|
| `GET /api/tabs` | | `200` and an array of tabs, newest first |
| `POST /api/tabs` | a file | `201` and a saved tab |
| `GET /api/tabs/{id}` | | `200` and a tab |
| `PATCH /api/tabs/{id}` | JSON `{"title": "...", "artist": "..."}`; leave a field out to keep it, send an empty artist to remove it | `200` and a tab |
| `DELETE /api/tabs/{id}` | | `204` |
| `GET /api/tabs/{id}/content?kind=current` | `kind` is `current` (default) or `original` | `200` and the file's bytes, with its format in the `X-Tab-Format` header |
| `PUT /api/tabs/{id}/content` | a file | `200` and a saved tab. Replaces the current content; the original, the title and the artist stay |
| `POST /api/tabs/{id}/last-played` | | `204` |

A tab:

```json
{
  "id": "019b4f0e-6c1a-7d52-9a3e-0f6f3f1c2b4d",
  "title": "Two Bar Walk",
  "artist": "Riffbook Tests",
  "instruments": "Guitar, Bass",
  "tunings": "Dropped D, Standard",
  "sourceFormat": "gp5",
  "isDraft": false,
  "derivedFromTabId": null,
  "createdAtUtc": "2026-12-24T10:00:00.123456Z",
  "updatedAtUtc": "2026-12-24T10:00:00.123456Z",
  "lastPlayedAtUtc": null
}
```

`artist`, `derivedFromTabId` and `lastPlayedAtUtc` can be null. `instruments` lists any of Guitar, Bass, Ukulele, Banjo, Piano, Drums and Other. `tunings` covers only the fretted instruments among them (not Piano, Drums or Other) and is empty when the file names none. Formats are `gp3`, `gp4`, `gp5`, `gpx`, `gp`, `musicxml` and `alphatex`.

A saved tab is `{"tab": <a tab>, "audioRemoved": false}`. Riffbook does not store audio: a Guitar Pro file with embedded audio is stored as a GP7 export of its score, and `audioRemoved` is then `true`. Any other file is stored exactly as sent.

Send a file as `multipart/form-data` with a file name; the first file in the form is used. The name must end in `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`, `.musicxml`, `.xml`, `.mxl` or `.alphatex` and match the content.

A refused file or name answers with problem details, whose `detail` can be shown to the person: `400` for a form without a whole file or for a bad title or artist, `413` for a file over 10 MB (10,485,760 bytes), and `422` for a file that is damaged, misnamed, not a tab, or too demanding to read.

The API reads each file with alphaTab in a separate process, one at a time, with a 256 MB heap and a time limit of 30 seconds. Set `TabReadTimeoutSeconds` to change the time limit.

## Web app

From `web/`:

```sh
npm ci
npm run dev       # development server
npm run lint
npm test
npm run build     # type check and production build into dist/
npm run preview   # serve the production build
```

The service worker and web app manifest are only produced by `npm run build`, so check installation with `npm run preview` and open the printed URL in Chrome or Edge.

### Worker

In production a Cloudflare Worker (`web/worker/`, set up in `web/wrangler.jsonc`) serves the built app and forwards `/api/*` to the API, so both share one address. `npm test` also runs the Worker's tests, in Cloudflare's runtime on your own computer and without an account.

## Deploying

The API runs on Render from `api/Dockerfile` and `render.yaml`, the web app and its Worker on Cloudflare, and the database on Neon. Until step 5 below is done, the Deploy workflow only prints that nothing was deployed.

Do these in order. Every account is on its free plan. If any of them asks for a card, stop: none is needed. Keep every value out of the repository.

1. **Neon.** Create a Free project with Postgres 18. Copy the connection string in its .NET form (`Host=...;`), with connection pooling off. Render needs it in step 4.
2. **Cloudflare.** Create a Free account. In Workers & Pages, note the account ID and the `workers.dev` subdomain. The public host is `riffbook.<subdomain>.workers.dev`. Create an API token from the "Edit Cloudflare Workers" template, limited to this account.
3. **Google Cloud.** Create a project, set up the OAuth consent screen for external users and publish it, so that people other than test users can sign in. Then create an OAuth client of type "Web application" with the redirect URI `https://<public host>/api/auth/signin-google`. No billing account is needed.
4. **Render.** Create a Hobby (free) workspace, then a new Blueprint from this repository. Check that the service `riffbook-api` shows the Free instance type, and fill in the values it asks for:

   | Name | Value |
   |---|---|
   | `ConnectionStrings__Riffbook` | from step 1 |
   | `Authentication__Google__ClientId`, `Authentication__Google__ClientSecret` | from step 3 |
   | `SessionKeyCertificate` | a new certificate, made as in [Session keys](#session-keys) |
   | `OwnerEmail` | the Google account that may sign in first |
   | `PublicHost` | the public host from step 2 |

   Note the service's address, `https://<name>.onrender.com`. From then on Render deploys each commit on `main` whose checks pass.
5. **GitHub.** In this repository's settings, under Secrets and variables, Actions, add:

   | Name | Kind | Value |
   |---|---|---|
   | `CLOUDFLARE_API_TOKEN` | secret | the token from step 2 |
   | `CLOUDFLARE_ACCOUNT_ID` | secret | the account ID from step 2 |
   | `RIFFBOOK_API_ORIGIN` | variable | the service's address from step 4 |

6. Run the Deploy workflow on `main` from the Actions tab. From then on it runs on every push to `main`.

To check, open `https://<public host>` and sign in. The free API sleeps after 15 idle minutes, so the first request can take about a minute.

The API builds the callback URL from the `X-Riffbook-Host` header that the Worker sends. It accepts only the value in `PublicHost`, and ignores any other value and every `X-Forwarded` header.

To roll back the API, turn off Auto-Sync first for the Blueprint in Render, then roll back the service to an earlier deploy. Do not go back to a version from before the session keys were encrypted: it cannot read them and stores a new one without encryption.

To stop deploying, delete the `CLOUDFLARE_API_TOKEN` secret and turn off auto-deploy for the service in Render.

## License

MIT, see `LICENSE`.
