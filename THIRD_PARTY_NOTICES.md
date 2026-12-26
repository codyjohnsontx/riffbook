# Third-party notices

Riffbook includes the following work by others.

## alphaTab

Riffbook reads, draws and plays tab files with [alphaTab](https://alphatab.net) 1.9.0, the npm package `@coderline/alphatab`, used unmodified.

- Copyright © 2026, Daniel Kuschny and Contributors.
- Licence: Mozilla Public License 2.0, https://www.mozilla.org/MPL/2.0/. The licence notice stays at the top of the alphaTab file in the built app.
- Source code: https://github.com/CoderLine/alphaTab (tag `v1.9.0`).
- alphaTab draws a "alphaTab.net" credit above the first line of a longer score. Its authors ask that the credit stays visible, and Riffbook does not hide, cover or crop it. See https://alphatab.net/docs/attribution.

alphaTab includes these works, as its own notice lists:

| Work | Copyright | Licence |
| --- | --- | --- |
| TinySoundFont (https://github.com/schellingb/TinySoundFont) | Copyright (C) 2017, 2018 Bernhard Schelling | MIT |
| SFZero (https://github.com/stevefolta/SFZero) | Copyright (C) 2012 Steve Folta | MIT |
| Bravura (https://github.com/steinbergmedia/bravura), the outline of the note in the credit | Copyright (C) 2015, Steinberg Media Technologies GmbH | SIL Open Font License 1.1, `web/public/fonts/Bravura-OFL.txt` |

## Sonivox SoundFont

The instrument sounds are `sonivox.sf2`, taken unmodified from the alphaTab package and served with the app.

- Based on the Sonivox EAS synthesizer of the Android Open Source Project (https://android.googlesource.com/platform/external/sonivox/), as published at https://musical-artifacts.com/artifacts/1517.
- Copyright (c) 2004-2006 Sonic Network Inc.
- Licence: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0. The notice that comes with the file is `web/public/soundfont/Sonivox-LICENSE.txt`.

## Fonts

Except for Noto Sans, the typefaces are served with the app and their licence files are in `web/public/fonts/`.

| Font | File | Copyright | Licence |
| --- | --- | --- | --- |
| Michroma, regular, Latin subset | `web/public/fonts/Michroma-latin-400.woff2` | Copyright 2011 The Michroma Project Authors (https://github.com/googlefonts/Michroma-font) | SIL Open Font License 1.1, `web/public/fonts/Michroma-OFL.txt` |
| DSEG7 Classic, bold | `web/public/fonts/DSEG7Classic-Bold.woff2` | Copyright (c) 2017, keshikan (http://www.keshikan.net), with Reserved Font Name "DSEG" | SIL Open Font License 1.1, `web/public/fonts/DSEG-OFL.txt` |
| Bravura, taken unmodified from the alphaTab package | built from `@coderline/alphatab/font/Bravura.woff2` | Copyright © 2015, Steinberg Media Technologies GmbH (http://www.steinberg.net/), with Reserved Font Name "Bravura" | SIL Open Font License 1.1, `web/public/fonts/Bravura-OFL.txt` |
| Noto Sans Regular, only the outlines of the words in alphaTab's "alphaTab.net" credit | none served; the outlines are inside alphaTab's code | Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic) | SIL Open Font License 1.1, https://github.com/notofonts/latin-greek-cyrillic/blob/main/OFL.txt |

Michroma is used for the lettering, except the words of a row in the library list. Those are in Arial or Helvetica as installed on the device, which is narrower and is not bundled. DSEG7 is used for digits in the small value windows, for fret numbers in the notes display and for the beat numbers of the count-in. Bravura is the music font alphaTab draws notation with.
