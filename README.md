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

`npm test` covers the sign-in screen, the signed-in layout, the library, the shared pieces, the playing screen and export against a mocked API.

### The library

Once signed in, the sidebar lists the person's tabs from `GET /api/tabs`: the title with the artist beside it, instruments, tunings, file format, when the tab was last played, and a draft mark. The API has none of the tab routes yet, and without the sign-in routes the app stops before this screen, so for now only the tests show it.

- Search looks in the title and the artist. The instrument keys narrow the list to Guitar, Bass or Ukulele. Both work on the list already loaded, without another request.
- Import sends the chosen files to `POST /api/tabs` one at a time and names the file being imported. A file the API refuses is listed with the API's own reason. A file over 10 MB is refused before it is sent.
- The three-dot key on a row renames the tab (`PATCH /api/tabs/{id}`) or deletes it (`DELETE /api/tabs/{id}`). Delete asks first.
- At phone width, and on a screen less than 500 px high such as a phone held sideways, the library and the open tab are separate screens, and the tab screen has a Library key that goes back.

### The look

The look is kept in `web/src/look/`. `tokens.css` is the one file that sets colours, typefaces, letter sizes and measures. The faceplate, glass display, key, soft key, field, knob and selector are components beside it, and the screens use only those. To see the pieces by themselves, run `npm run dev` and open `/pieces.html`. That page is for development and is not part of `npm run build`.

### The playing screen

Opening `/tabs/{id}` shows one tab. The app asks the API for `GET /api/tabs/{id}` (the title, artist and the instrument and tuning summaries) and `GET /api/tabs/{id}/content` (the file, with its format in the `X-Tab-Format` header), and alphaTab 1.9.0 reads the file in the browser. The code is in `web/src/player/`. The API has neither route yet, and like the library this screen comes after sign-in, so for now only the tests and the development page described below show it.

The window has two displays, each switched by its own key. The last one lit stays lit.

- **Notes** shows the chosen bar of the chosen track as strings and frets, highest string at the top. Fret numbers take the colour of their string. A screen reader gets the same notes as a list.
- **Sheet** is alphaTab's own drawing of the track: tab, with standard notation when the file has it. The chosen bar is marked. Click a bar to choose it.

Prev bar and Next bar step through the bars. A file with more than one track gets a track selector. A track the file has no tab for (a piano part, say) still shows its sheet, and the notes display says there are no frets to show. A bar with a repeat sign shows the notes of the bar or the two bars it repeats. A file that cannot be read shows a message in place of the displays, and a sheet that is not drawn within 30 seconds says so. At phone width, and on a phone held sideways, the window takes the height the screen has left between the tab's name and the keys, and never less than 460 px, so on a low screen the page scrolls.

Nothing plays yet. The transport and the practice tools come in later changes. alphaTab's synthesizer and the SoundFont are already loaded with a tab, so those changes only add controls.

alphaTab draws a "alphaTab.net" credit above the first line of a score of more than ten bars. Its authors ask that it stays visible, so do not hide, cover or crop it (https://alphatab.net/docs/attribution).

**What a tab adds to the download.** Nothing below is fetched until a tab opens, and the service worker does not fetch it ahead of time. Everything is served by the app itself; there is no request to another site.

| File | Size | Compressed (gzip) |
| --- | --- | --- |
| The playing screen (`TabView`), code and styles | 22 kB | 9 kB |
| alphaTab, with the exporters | 1,307 kB | 321 kB |
| Bravura music font (`.woff2`) | 313 kB | already compressed |
| Sonivox SoundFont (`.sf2`) | 1,352 kB | 711 kB if the host compresses it |

alphaTab's worker and audio worklet are two more files of about 1 kB each that reuse the alphaTab file. The first page load, before any tab opens, is 285 kB of code (89 kB compressed).

To see the screen without an API or a sign-in, run `npm run dev` and open `/player.html`. It opens self-written test files from `web/src/player/fixtures/` (several tracks, four to eight strings, a 180-bar file, a Guitar Pro file and a damaged file) in the same frame the app uses. Like `/pieces.html`, it is for development and is not part of `npm run build`.

### Export

The Export key in the open tab's header opens a list of formats. Choosing one makes the file in the browser, from the score alphaTab has read, and downloads it. Nothing is sent to the server.

| Format | File | What the file holds |
| --- | --- | --- |
| Guitar Pro 7 | `.gp` | The tab, for Guitar Pro 7 and later. Some details change or are lost, as listed below. |
| alphaTex | `.alphatex` | The whole tab, as text. |
| MIDI | `.mid` | Sound only, one MIDI track for each track of the tab. Strings, frets and tab marks are lost, and repeats are written out. In a tab with more than 15 tracks besides drums, some tracks share a MIDI channel, and with it volume, pan and bends. Tracks with the same instrument share first. |

- The menu says what a format loses, so the Guitar Pro 7 and MIDI entries carry those notes. The Guitar Pro 7 one names examples. The full list below is what was measured with alphaTab 1.9.0, and alphaTex keeps all of it:
  - Bends and whammy bar moves with more than three points are simplified or left out.
  - A bend grace note becomes a full note and makes the rest of its bar late.
  - A short bar after the first becomes a full bar and makes the rest of the tune late.
  - Tempos are cut to whole numbers.
  - Slurs, trill speed, and volume and balance changes during the tune are lost.
- A part that sounds higher or lower than it is written (alphaTex's `\transpose`) sounds the same in every format. A Guitar Pro file has no place for that setting, so it holds such a part as it sounds: the strings are tuned up or down by that much, and the strings and frets stored in the file stay the same. The fret numbers on the drawn sheet can differ, because alphaTab adds the setting to the frets it draws.
- The file is named after the tab's title. What a file name cannot hold is taken out or replaced: slashes, colons, line breaks, a name Windows keeps for a device, and anything past 180 bytes. A title with nothing left becomes `tab`.
- The key opens and closes the list. Tab moves through the formats, Escape closes the list, and so does a press or a move of the keyboard to anywhere else. At phone width the list takes a line of its own under the tab's name.
- The formats are the `EXPORT_FORMATS` list in `web/src/player/exporters.ts`. MusicXML is not in it yet: its exporter is a separate change, and adding it is one more entry in that list.

`npm test` exports each test file, reads the result again and compares: notes, strings, frets and note lengths for Guitar Pro 7 and alphaTex, read back by alphaTab, and pitches and times for MIDI, read back by a small MIDI reader in the test. One of the test files has transposed parts. Other tests check the channel and instrument each MIDI track plays on, that bends stay on their notes in a tune that opens with a grace note, that a trill in a transposed part has both its pitches, and that Guitar Pro 7 changes or leaves out what the list above says and alphaTex keeps it.

## License

MIT, see `LICENSE`. alphaTab, the SoundFont and the fonts have their own licences, listed in `THIRD_PARTY_NOTICES.md`.
