# Riffbook

An installable web app for storing, converting and playing tablature. This repository holds an ASP.NET Core API (`api/`) and a React front end (`web/`). Both are still skeletons: the web app has readers for plain-text tabs (`web/src/formats/textTab.ts`) and for PDFs with text in them (`web/src/formats/textPdf.ts`), but no screen uses them yet.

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

## License

MIT, see `LICENSE`. Bundled work by others has its own licences, listed in `THIRD_PARTY_NOTICES.md`.
