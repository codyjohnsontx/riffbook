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

`npm test` covers the sign-in screen, the signed-in layout, the library, the shared pieces, the playing screen, the Share dialog and the shared tab page against a mocked API.

### The library

Once signed in, the sidebar lists the person's tabs from `GET /api/tabs`: the title with the artist beside it, instruments, tunings, file format, when the tab was last played, and a draft mark. The API has none of the tab routes yet, and without the sign-in routes the app stops before this screen, so for now only the tests show it.

- Search looks in the title and the artist. The instrument keys narrow the list to Guitar, Bass or Ukulele. Both work on the list already loaded, without another request.
- Import sends the chosen files to `POST /api/tabs` one at a time and names the file being imported. A file the API refuses is listed with the API's own reason. A file over 10 MB is refused before it is sent.
- The three-dot key on a row renames the tab (`PATCH /api/tabs/{id}`) or deletes it (`DELETE /api/tabs/{id}`). Delete asks first.
- At phone width, and on a screen less than 500 px high such as a phone held sideways, the library and the open tab are separate screens, and the tab screen has a Library key that goes back.

### The look

The look is kept in `web/src/look/`. `tokens.css` is the one file that sets colours, typefaces, letter sizes and measures. The faceplate, glass display, key, play key, soft key, field, knob and selector are components beside it, and the screens use only those. To see the pieces by themselves, run `npm run dev` and open `/pieces.html`. That page is for development and is not part of `npm run build`.

### The playing screen

Opening `/tabs/{id}` shows one tab and plays it. The app asks the API for `GET /api/tabs/{id}` (the title, artist and the instrument and tuning summaries) and `GET /api/tabs/{id}/content` (the file, with its format in the `X-Tab-Format` header), and alphaTab 1.9.0 reads the file in the browser. The code is in `web/src/player/`. The API has neither route yet, and like the library this screen comes after sign-in, so for now only the tests and the development page described below show it.

The window has two displays, each switched by its own key. The last one lit stays lit.

- **Notes** shows the chosen bar of the chosen track as strings and frets, highest string at the top. Fret numbers take the colour of their string. A screen reader gets the same notes as a list.
- **Sheet** is alphaTab's own drawing of the track: tab, with standard notation when the file has it. The chosen bar is marked. Click a bar to choose it.

A file with more than one track gets a track selector. A track the file has no tab for (a piano part, say) still shows its sheet, and the notes display says there are no frets to show. A bar with a repeat sign shows the notes of the bar or the two bars it repeats. A file that cannot be read shows a message in place of the displays, and a sheet that is not drawn within 30 seconds says so. At phone width, and on a phone held sideways, the window takes the height the screen has left between the tab's name and the keys, and never less than 460 px, so on a low screen the page scrolls.

**The transport** is the row of keys under the window. alphaTab's synthesizer plays every track of the file with the Sonivox SoundFont.

- The round key plays and pauses. So does Space, unless the focus is in a field or on a key, where Space types or presses that key as usual.
- Restart goes back to the first bar. Prev bar and Next bar step through the bars, and a click on a bar of the sheet goes to it. While playing, the tab plays on from the new bar.
- The window's title line counts the bars ("Bar 3 of 16"). While playing, the notes display, the mark on the sheet and the counter follow the player. A lit line shows the beat: alphaTab's own cursor in the sheet, and a line before the notes of the moment in the notes display.
- Auto-scroll keeps the bar being played in view in the sheet. Switched off, the sheet stays where it was scrolled to until a bar is chosen by hand.
- The sounds are fetched when the tab opens. Until they have arrived the play key is off and the title line says "Loading sounds". If they do not arrive it says so, with a key that fetches them again. The bars can be looked through either way.
- A browser gives no sound until the page has been clicked or a key pressed. If Play is asked for and the sound does not start, the player is paused again and the title line says "The browser is holding the sound back. Press Play again."
- alphaTab fetches the code that makes the sound at the first Play. If the player has not moved five seconds after Play, that fetch is taken to have failed: the player is paused and the title line says the sounds did not load, with the key that fetches them again.
- The first time a tab is heard after it was opened, the app sends `POST /api/tabs/{id}/last-played`, and the tab's row in the library says "Played today". It is sent once for each time the tab is opened. If it fails, nothing is shown.

Speed, loop, metronome, count-in, mute and solo are not here yet.

alphaTab draws a "alphaTab.net" credit above the first line of a score of more than ten bars. Its authors ask that it stays visible, so do not hide, cover or crop it (https://alphatab.net/docs/attribution).

**What a tab adds to the download.** Nothing below is fetched until a tab opens, and the service worker does not fetch it ahead of time. Everything is served by the app itself; there is no request to another site.

| File | Size | Compressed (gzip) |
| --- | --- | --- |
| The playing screen (`TabView`), code and styles | 22 kB | 9 kB |
| alphaTab | 1,250 kB | 307 kB |
| Bravura music font (`.woff2`) | 313 kB | already compressed |
| Sonivox SoundFont (`.sf2`) | 1,352 kB | 711 kB if the host compresses it |

alphaTab's worker and audio worklet are two more files of about 1 kB each that reuse the alphaTab file. The first page load, before any tab opens, is 292 kB of code (91 kB compressed).

To see and hear the screen without an API or a sign-in, run `npm run dev` and open `/player.html`. It opens the self-written test files in `web/src/player/fixtures/` (several tracks, four to eight strings, a 180-bar file, a Guitar Pro file and a damaged file) in the same frame the app uses. At phone width it shows the tab alone, as the app does; add `#0` to `#4` to the address to pick the file there. Like `/pieces.html`, it is for development and is not part of `npm run build`.

### Sharing a tab

The open tab has a Share link key beside its name. It opens a dialog that asks the API for the tab's link with `POST /api/tabs/{id}/share` and shows it as `/s/{token}` on the app's own address. The code is in `web/src/share/`. The API has no share routes yet, and like the playing screen the dialog comes after sign-in, so for now only the tests show it.

- Opening the dialog is what shares the tab. A tab has one link at a time, so the dialog shows the same link each time until Stop sharing.
- Copy link puts the link on the clipboard. If the browser refuses, the dialog says so and selects the link, ready to copy by hand.
- Stop sharing sends `DELETE /api/tabs/{id}/share` and the link stops working for good. If that fails and the link is seen to work, the dialog says the link still works. If the API gives no answer, the dialog says the link may still work and offers Stop sharing again, but not Copy link. Sharing again makes a new link.
- The API answers 404 to Stop sharing for a tab that was deleted, and also for a tab of another account, whose link it leaves alone. So after a 404, or any other error status, the dialog asks for the link with `GET /api/shared/{token}`. It says sharing has stopped only when the link is gone, that the link still works only when the API sends the tab, and otherwise that it may still work.
- Close and Escape close the dialog and put the focus back on the Share link key. Both wait while Stop sharing is under way, so its outcome is not missed. If the server is slow to make or stop the link, the dialog shows "Waking the server".

`/s/{token}` is the shared tab page, for anyone who has the link, signed in or not. It asks the API for `GET /api/shared/{token}` and nothing else: not who is signed in, not the library, and playing there does not save last played. The page shows the tab's title, the same window and transport as the playing screen, and a Sign in key. A link that is unknown or was stopped shows "This link no longer works". A slow first answer shows "Waking the server", as in the rest of the app. The page opens without a sign-in, but until the API has the share routes it answers 404 and every link shows "This link no longer works".

The token is the only thing that protects a shared tab, so the app keeps it out of the console, and `index.html` sets the `no-referrer` policy so that no page of the app tells another site its address.

## License

MIT, see `LICENSE`. alphaTab, the SoundFont and the fonts have their own licences, listed in `THIRD_PARTY_NOTICES.md`.
