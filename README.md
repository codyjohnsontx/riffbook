# Riffbook

An installable web app for storing, converting and playing tablature. This repository holds an ASP.NET Core API (`api/`) and a React front end (`web/`). Both are empty skeletons for now.

## Requirements

- .NET SDK 11.0.101 or a later 11.0 feature band (see `global.json`)
- Node.js 26 (see `web/.nvmrc`)

## API

From the repository root:

```sh
dotnet build
dotnet test
dotnet run --project api/src/Riffbook.Api
```

The API listens on http://localhost:5010. `GET /health` returns `{"status":"ok"}`.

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

The app calls the API on its own origin. `npm run dev` and `npm run preview` forward `/api` to http://localhost:5010; set `RIFFBOOK_API_URL` to forward to another address. The API has no sign-in routes yet, so today the app ends on "Riffbook could not load your account":

- With the API running, `GET /api/me` answers 404 and the message shows at once.
- Without it, the proxy answers 502, and the app shows "Waking the server" and retries for 90 seconds first.

`npm test` covers the sign-in screen and the signed-in layout against a mocked API.

## License

MIT, see `LICENSE`.
