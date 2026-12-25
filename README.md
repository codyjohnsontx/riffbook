# Riffbook

An installable web app for storing, converting and playing tablature. This repository holds an ASP.NET Core API (`api/`) and a React front end (`web/`). The API has its database layer and sign-in, and the front end is an empty skeleton for now.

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
