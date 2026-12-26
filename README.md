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

`web/.npmrc` sets `ignore-scripts`, so `npm ci` and `npm install` run no package's install script, and CI passes `--ignore-scripts` as well. This is because `@openuidev/lang-core`, which the lessons use, has an install script that sends installation telemetry. Keep the setting when adding packages; nothing Riffbook depends on needs an install script.

The service worker and web app manifest are only produced by `npm run build`, so check installation with `npm run preview` and open the printed URL in Chrome or Edge.

The app calls the API on its own origin. `npm run dev` and `npm run preview` forward `/api` to http://localhost:5010. The API has no sign-in routes yet, so today the app ends on "Riffbook could not load your account":

- With the API running, `GET /api/me` answers 404 and the message shows at once.
- Without it, the proxy answers 502, and the app shows "Waking the server" and retries for 90 seconds first.

`npm test` covers the sign-in screen, the signed-in layout, the library, the shared pieces, the playing screen with its practice tools and fretboard, and the lessons with their reader, voice and saved files, against a mocked API, and the scale and chord shapes against known answers.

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

The window has three displays, each switched by its own key. The last one lit stays lit.

- **Notes** shows the chosen bar of the chosen track as strings and frets, highest string at the top. Fret numbers take the colour of their string. A screen reader gets the same notes as a list.
- **Sheet** is alphaTab's own drawing of the track: tab, with standard notation when the file has it. The chosen bar is marked. Click a bar to choose it.
- **Fretboard** draws the neck of the chosen track and lights the notes under the sheet's cursor. It starts switched off. More about it is below.

A file with more than one track gets a track selector. A track the file has no tab for (a piano part, say) still shows its sheet, and the notes and fretboard displays say there are no frets to show. A bar with a repeat sign shows the notes of the bar or the two bars it repeats. A file that cannot be read shows a message in place of the displays, and a sheet that is not drawn within 30 seconds says so. At phone width, and on a phone held sideways, the window takes the height the screen has left between the tab's name and the keys, and never less than 460 px, or 700 px with the fretboard shown, so on a low screen the page scrolls. Beside the library the window gets what the keys leave of the screen. With the notes and the sheet both on, the sheet keeps at least 120 px, and the notes display gives up height for it, down to rows as high as its smallest digits. A window too short for the displays that are shown scrolls, and it is scrolled down to the fretboard when that is switched on.

**The transport** is the row of keys under the window. alphaTab's synthesizer plays every track of the file with the Sonivox SoundFont.

- The round key plays and pauses. So does Space, unless the focus is in a field or on a key, where Space types or presses that key as usual.
- Restart goes back to the first bar. Prev bar and Next bar step through the bars, and a click on a bar of the sheet goes to it. While playing, the tab plays on from the new bar. With a loop set, all of these stay inside the loop, except while the ends of a new one are being chosen.
- The window's title line counts the bars ("Bar 3 of 16"). While playing, the notes display, the mark on the sheet and the counter follow the player. A lit line shows the beat: alphaTab's own cursor in the sheet, and a line before the notes of the moment in the notes display.
- Auto-scroll, a key among the practice tools, keeps the bar being played in view in the sheet, also when the sheet gets lower because another display is switched on beside it. A bar taller than the sheet is shown from its foot, where its tab is. Switched off, the sheet stays where it was scrolled to until a bar is chosen by hand.
- The sounds are fetched when the tab opens. Until they have arrived the play key is off and the title line says "Loading sounds". If they do not arrive it says so, with a key that fetches them again. The bars can be looked through either way.
- A browser gives no sound until the page has been clicked or a key pressed. If Play is asked for and the sound does not start, the player is paused again and the title line says "The browser is holding the sound back. Press Play again."
- alphaTab fetches the code that makes the sound at the first Play. If the player has not moved, or started its count-in, five seconds after Play, that fetch is taken to have failed: the player is paused and the title line says the sounds did not load, with the key that fetches them again.
- The first time a tab is heard after it was opened, the app sends `POST /api/tabs/{id}/last-played`, and the tab's row in the library says "Played today". It is sent once for each time the tab is opened. If it fails, nothing is shown.

**The practice tools** are under the transport. On a tablet or computer they are always shown. At phone width (640 pixels or less), and on a screen less than 500 px high such as a phone held sideways, they start out put away, and a Practice key shows and hides them. Beside the library the tools have a greatest height, so that the tab keeps its room, and scroll past it: what the screen's height leaves after 650 px (760 px in a window up to 1100 px wide, where the keys wrap), but at least 22 percent of that height and at most 35. In a window up to 800 px high, a laptop's for one, the keys under the tab and the knob are also a little smaller. At 1366 by 650, 1280 by 720 and 1024 by 768 all strings and 120 px of the sheet show with the tools open. A window that is both narrow and very low, 1024 by 600 for one, still has no room for the sheet under the notes; switching Notes off shows it. The code is in `web/src/player/`: `practice.ts` (the settings), `practiceStore.ts` (keeping them on the device), `PracticeTools.tsx` (the keys) and `engine.ts` (alphaTab).

- **Speed.** The knob goes from 25 to 150 percent in steps of 5. The -10% and +10% keys move it by ten, and 100% puts it back. The small window beside them shows the tempo that is heard, in beats a minute: the tab's own tempo where the player is, at the speed chosen, so it follows a change of tempo in the tab. The pitch is the same at every speed. A speed changed while playing leaves the player where it is.
- **Loop.** Press Set loop, then click two bars of the sheet, in either order: those bars and the ones between are played over and over. A click with Shift held does the same from the chosen bar to the clicked one. Without a mouse, press Set loop, go to a bar with the bar keys and press "Use bar 3" in the window's title line, then do the same for the other end. While the ends are being chosen a loop that was already set lets go, so every bar can be reached; press Set loop again to give up and go back to it. The loop is drawn in the sheet and its bars are shown beside the keys. A new loop sends the player to its first bar, playing or not. Clear ends the loop, and the tab plays on past it.
- A repeat inside a loop is played with its repeats. A loop that starts or ends part way into a repeat uses the time through that keeps to the loop's own bars. Only when the tab never plays those bars without leaving them (a loop from one ending of a repeat into another, say) are the bars played in between heard too.
- **Metronome** clicks on every beat. **Count-in** clicks one bar before playing starts, each time Play is pressed, and part way into a bar also the beats of that bar up to there. It shows the beat numbers in large digits over the tab. It does not count again each time a loop comes round. A bar, a speed or a loop chosen during the count is used once the count is over, and so is the metronome switched on or off. The count has the tempo of the bar it leads into, also where the tab changes tempo at that bar. For that the player is given every change of tempo 5 milliseconds early, because alphaTab counts at the tempo it last played.
- **Mute and Solo** for each track. While any track is soloed, only the soloed tracks are heard. A muted track is silent even when it is soloed. The metronome is heard either way. Tracks that the file puts on the same MIDI channel are muted and soloed together.
- The speed, the loop, the metronome, the count-in, the mutes and the solos, and whether the fretboard is shown, are kept for each tab on the device, in IndexedDB (the database `riffbook-practice`), and are there when the tab is opened again. They are not sent to the API. A kept setting that no longer fits the tab (a loop that reaches past the last bar, a mute of a track the tab no longer has) goes back to how a tab starts out, and the rest are used. Where the browser gives no storage, the tools still work and the settings last until the tab is closed. Deleting a tab does not yet remove what was kept for it.

**The fretboard** has a row for each string of the chosen track, highest at the top, with the open strings and frets 1 to 12, or as far as the track or a drawn shape goes, and no further than fret 36. The strings and their tuning come from the track, so a bass, a ukulele and a seven-string guitar each get their own neck. The code is in `web/src/player/Fretboard.tsx` and `fretboard.css`.

- The notes under the cursor are lit in the colour of their string, with the note's name on them. A muted note is an X, and a note held over from the beat before is a ring. With a capo, frets are counted from the capo and the names are the notes that sound.
- The notes are lit in the same call in which alphaTab places its cursor, not from React state. `engine.ts` gives alphaTab a cursor handler that passes each call on to alphaTab's own and then reports the notes of the beat (`notesUnderCursor` in `notes.ts`), and the display switches classes on places it has already drawn. A note of another voice counts as sounding from when alphaTab plays it to when it ends, so with swing it is lit when it is heard, not where it is written. In a bar with a repeat sign alphaTab keeps its cursor on that bar's own rest, so the fretboard lights nothing there, while the notes display shows the bar that is repeated. With reduced motion the beat cursor does not glide, and it is moved in that same call.
- A neck wider than the window scrolls sideways, and follows the lit notes. A fretboard narrower than 560 px, on a phone or in a narrow window beside the library, puts the Shape field on a row with its name and its two keys on the row under it.
- **Shape** takes the name of a chord or a scale and draws it under the lit notes, with the root as a square. A root alone, or with `m`, `min`, `minor`, `maj` or `major`, is a chord: `C`, `Am`, `E minor`. Anything longer is a scale: `A minor pentatonic`, `C major scale`, `E blues at fret 12`. A scale with no fret is drawn from the open strings to fret 12, and with one it is the four frets from there. A name that cannot be read, or a shape that is not known, gets a message that says what is. The shape is not kept when the tab is closed.
- Scales are major, natural minor, major pentatonic, minor pentatonic and blues, in any tuning. Chords are the eight open shapes C, D, Dm, E, Em, G, A and Am, for a six-string guitar in standard tuning without a capo.
- A screen reader gets the notes under the cursor and the drawn shape in words. The words for the cursor are not announced as they change.

The scale and chord code is in `web/src/theory/` (`pitch.ts`, `scales.ts`, `chords.ts`, `shapes.ts`). It uses neither React nor alphaTab: a tuning is a list of MIDI notes, highest string first.

alphaTab draws a "alphaTab.net" credit above the first line of a score of more than ten bars. Its authors ask that it stays visible, so do not hide, cover or crop it (https://alphatab.net/docs/attribution).

**What a tab adds to the download.** Nothing below is fetched until a tab opens, and the service worker does not fetch it ahead of time. Everything is served by the app itself; there is no request to another site.

| File | Size | Compressed (gzip) |
| --- | --- | --- |
| The playing screen (`TabView`) and the sheet it shares with the lessons, code and styles | 55 kB | 20 kB |
| alphaTab | 1,250 kB | 308 kB |
| Bravura music font (`.woff2`) | 313 kB | already compressed |
| Sonivox SoundFont (`.sf2`) | 1,352 kB | 711 kB if the host compresses it |

alphaTab's worker and audio worklet are two more files of about 1 kB each that reuse the alphaTab file. The first page load, before any tab or lesson opens, is 289 kB of code (90 kB compressed).

To see and hear the screen without an API or a sign-in, run `npm run dev` and open `/player.html`. It opens the self-written test files in `web/src/player/fixtures/` (several tracks, four to eight strings, a 180-bar file, a Guitar Pro file and a damaged file) in the same frame the app uses. At phone width it shows the tab alone, as the app does; add `#0` to `#4` to the address to pick the file there. Each test file keeps its practice settings like a tab of its own. Like `/pieces.html`, it is for development and is not part of `npm run build`.

### Lessons

The Lessons key in the sidebar opens the saved lessons at `/lessons`, and each lesson has its own address, `/lessons/<id>`. Like the rest of the app they are behind sign-in. A lesson is read one sentence at a time. While a sentence is said it is shown at the top of the window, and the fretboard, tab and sheet music that belong to it appear under it. When a sentence asks for bars to be heard, the lesson plays them once on the tab and lights their notes on the fretboard, then goes on. The tab's own keys, except the speed, wait while the lesson is read and while it is paused in the middle of such bars. The keys under the window are Start (then Pause and Resume), Restart and Mute, and the voice is chosen beside the lesson's name. After the last sentence the tab stays: it has Play, a speed in steps of 10%, a Loop key for each group of bars the lesson pointed at, and a key for each level when the exercise has easier versions.

**What a lesson is.** A lesson is a text file in `web/public/lesson-files/`, listed in `web/src/lessons/catalog.ts`. A line is either a sentence to say or, under it, a statement that draws something while that sentence is said:

```
The round dots are A minor.
board = Fretboard([am, c, stay], "A minor to C")
am = Chord("Am")
```

The statements are [OpenUI Lang](https://www.openui.com), and OpenUI's renderer draws them with the parts in `web/src/lessons/library.tsx`: `Lesson`, `Fretboard`, `Scale`, `Chord`, `Mark`, `Shared`, `Score`, `Bars`, `Listen` and `Tip`. A lesson names things and never gives a fret or a note of tab. `Scale("A", "minor pentatonic", 5)` and `Chord("Am")` are worked out by `web/src/theory/`, `Shared("Am", "C")` rings the fretted notes two chords have in common, and `Score("gravel-road", [...], "Outline")` asks for an exercise and a level by name. The exercises are alphaTex files in `web/src/lessons/exercises/`, listed in `exercises.ts`, and are drawn and played by the same alphaTab player as an open tab. Every lesson and exercise was written for Riffbook; none is taken from a song. No model writes or changes a lesson, and nothing here needs a key or an account.

At phone width, and on a screen less than 500 px high such as a phone held sideways, an open lesson is as high as the screen: the sentence and the lesson's keys stay on it while the parts scroll in the window. On a low, wide screen the keys stand beside the window, and once the lesson is over its last sentence scrolls away with the parts.

A lesson whose file is missing shows "Riffbook could not load this lesson" with a Try again key. A scale, chord, note, exercise, level or bar that does not exist, and a part that is not in the list above, each get a message in the place where they would have been drawn, and the rest of the lesson is still read and drawn.

**The voice.** The lesson page knows the voice only as the `Narrator` in `web/src/lessons/voice.ts`: load the sentences, say one, pause, resume, mute, stop. The narrator that ships plays recordings. `web/public/voices/voices.json` lists the voices, and each voice is a folder with a `recordings.json` beside its sound files:

```
web/public/voices/voices.json             {"voices": [{"id": "...", "name": "...", "accent": "...", "recordings": "<folder>/recordings.json"}]}
web/public/voices/<folder>/recordings.json  {"sentences": {"<the sentence, exactly as the lesson has it>": {"file": "<file>.mp3", "seconds": 3.07}}}
```

So a voice is replaced, added or taken away by changing those files, and no code changes: put the new files in a folder, and add, change or remove its entry in `voices.json`. The first voice in the list is used until a person picks another, and the choice is kept on the device. Only the chosen voice is fetched, and of it only the sentences of the lesson that is open. A sentence is found by its exact text, so a sentence that is reworded has no recording until it is recorded again. A sentence without a recording, a missing sound file, a missing list, or a browser that does not start the sound: each is shown as timed text at reading speed, and the title line of the window says why. The browser's own speech is never used, and the app contains no speech model and no text-to-phoneme code. To speak in another way, write another `Narrator` and hand it to `LessonView`.

The app comes with five voices, each about 0.6 MB of MP3 files in `web/public/voices/`: Heart, Bella, Michael and Fenrir (American) and Emma (British). They were made ahead of time on a developer's machine with the Kokoro-82M speech model (see `THIRD_PARTY_NOTICES.md`); the model is not part of the app. The voices can be swapped by changing these files and the list, as described above.

**Nothing leaves the app.** OpenUI is used only to read and draw the statements: there is no model call. In a development build OpenUI's React package adds a debugging widget that it downloads from a public CDN. `web/src/lessons/no-devtools.ts` switches the widget off, and `vite.config.ts` replaces the widget's package with an empty one, so neither `npm run dev` nor the built app asks another site for anything. The package's optional runtime telemetry is off unless an environment variable turns it on, and its code is not in the built app.

**What a lesson adds to the download.** Nothing below is fetched until a lesson opens, and the service worker does not fetch it ahead of time.

| File | Size | Compressed (gzip) |
| --- | --- | --- |
| The lesson page (`LessonView`) with OpenUI, code and styles | 225 kB | 71 kB |
| The sheet it shares with the playing screen, alphaTab, the music font and the SoundFont | as in the table above | |
| A lesson's text | 1 to 2 kB | |
| The recordings of one lesson in one voice | 160 to 235 kB | already compressed |

To see and hear the lessons without an API or a sign-in, run `npm run dev` and open `/lessons-page.html`. It opens the saved lessons in the same frame the app uses, and two checks: a lesson that names things Riffbook does not have, and one whose file is missing. At phone width it shows the lesson alone; add `#0` to `#4` to the address to pick one. It is for development and is not part of `npm run build`.

## License

MIT, see `LICENSE`. alphaTab, the SoundFont, the fonts and the packages that read and draw the lessons have their own licences, listed in `THIRD_PARTY_NOTICES.md`.
