# Riffbook

An installable web app for storing, converting and playing tablature. This repository holds an ASP.NET Core API (`api/`) and a React front end (`web/`). The API has its database layer, sign-in, the tab library and share links, and the front end is an empty skeleton for now.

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

The callback path to register with Google is `/api/auth/signin-google`. State-changing requests must carry an `X-Riffbook` header.

### Library

Each person sees only their own tabs, unless a tab is shared by link. Someone else's tab answers `404`, the same as one that does not exist.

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

A saved tab is `{"tab": <a tab>, "audioRemoved": false}`. Riffbook does not store audio: a Guitar Pro file with embedded audio is stored as a GP7 export of its score, and `audioRemoved` is then `true`. A compressed MusicXML file with audio in it is refused. Any other file is stored exactly as sent.

Send a file as `multipart/form-data` with a file name; the first file in the form is used. The name must end in `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`, `.musicxml`, `.xml`, `.mxl` or `.alphatex` and match the content.

A refused file or name answers with problem details, whose `detail` can be shown to the person: `400` for a form without a whole file or for a bad title or artist, `408` for a file that takes too long to arrive, `413` for a file over 10 MB (10,485,760 bytes), `422` for a file that is damaged, misnamed, not a tab, without music, or too demanding to read, and `503` with a `Retry-After` header when too many uploads are waiting.

The API handles one upload at a time. Up to ten more wait for their turn, and any beyond those get the `503`. A file must arrive within 60 seconds of its turn; set `UploadTimeoutSeconds` to change that. The API reads each file with alphaTab in a separate process, with a 256 MB heap and a time limit of 30 seconds; set `TabReadTimeoutSeconds` to change that.

### Sharing

A tab's owner can share it by link. Anyone with the link can read that one tab without signing in, and nothing else in the library.

| Route | Request | Answer |
|---|---|---|
| `POST /api/tabs/{id}/share` | | `200` and `{"token": "..."}`. A tab has one active link, so asking again returns the same token |
| `DELETE /api/tabs/{id}/share` | | `204`, also when the tab is not shared. The link stops working for good; sharing again makes a new token |
| `GET /api/shared/{token}` | no sign-in | `200` and the shared tab |

The shared tab holds the title, the format and the file's bytes in base64:

```json
{
  "title": "Two Bar Walk",
  "format": "gp5",
  "content": "GEZJQ0hJRVI..."
}
```

The link follows the tab: after a rename or a saved edit it shows the new title and content. Recordings and sync points are never part of it. Deleting the tab ends the link. An unknown, malformed or revoked token gets the same `404`. Every answer to a token carries `Cache-Control: no-store`.

A token is 128 random bits in base64url, 22 characters long.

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

## License

MIT, see `LICENSE`.
