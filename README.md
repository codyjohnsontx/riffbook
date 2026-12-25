# Riffbook

An installable web app for storing, converting and playing tablature. This repository holds an ASP.NET Core API (`api/`) and a React front end (`web/`). The API is an empty skeleton for now.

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

The app calls the API on its own origin. `npm run dev` and `npm run preview` forward `/api` to http://localhost:5010. The API has no sign-in routes yet, so today the app ends on "Riffbook could not load your account":

- With the API running, `GET /api/me` answers 404 and the message shows at once.
- Without it, the proxy answers 502, and the app shows "Waking the server" and retries for 90 seconds first.

`npm test` covers the sign-in screen, the signed-in layout, the library and the shared pieces against a mocked API.

### The library

Once signed in, the sidebar lists the person's tabs from `GET /api/tabs`: the title with the artist beside it, instruments, tunings, file format, when the tab was last played, and a draft mark. The API has none of the tab routes yet, and without the sign-in routes the app stops before this screen, so for now only the tests show it.

- Search looks in the title and the artist. The instrument keys narrow the list to Guitar, Bass or Ukulele. Both work on the list already loaded, without another request.
- Import sends the chosen files to `POST /api/tabs` one at a time and names the file being imported. A file the API refuses is listed with the API's own reason. A file over 10 MB is refused before it is sent.
- The three-dot key on a row renames the tab (`PATCH /api/tabs/{id}`) or deletes it (`DELETE /api/tabs/{id}`). Delete asks first.
- At phone width, and on a screen less than 500 px high such as a phone held sideways, the library and the open tab are separate screens, and the tab screen has a Library key that goes back.

### The look

The look is kept in `web/src/look/`. `tokens.css` is the one file that sets colours, typefaces, letter sizes and measures. The faceplate, glass display, key, soft key, field and knob are components beside it, and the screens use only those. To see the pieces by themselves, run `npm run dev` and open `/pieces.html`. That page is for development and is not part of `npm run build`.

## License

MIT, see `LICENSE`. The bundled fonts have their own licences, listed in `THIRD_PARTY_NOTICES.md`.
