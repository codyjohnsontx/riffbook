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

## OpenUI and Zod

The lessons are read and drawn with these packages, used unmodified and built into the app. They read the statements of a saved lesson and draw them. No model is called.

| Package | Copyright | Licence |
| --- | --- | --- |
| `@openuidev/react-lang` 1.4.2, with `@openuidev/lang-core` 1.4.2 and `@openuidev/observability` 0.0.4 (https://github.com/thesysdev/openui) | Copyright (c) 2011-2024 Thesys Inc. | MIT |
| `zod` 4.6.7 (https://github.com/colinhacks/zod) | Copyright (c) 2025 Colin McDonnell | MIT |

`@openuidev/lang-core` has an install script that sends installation telemetry. Riffbook installs packages without running install scripts (`web/.npmrc`). The debugging widget `@openuidev/devtools` is replaced by an empty file and is not in the app.

## Lesson voice recordings

The MP3 files in `web/public/voices/` are speech made ahead of time with the Kokoro-82M model, from the sentences of Riffbook's own lessons. Only the recordings are served with the app. The model, its voice files and the software that ran it are not part of the app.

- Model: `onnx-community/Kokoro-82M-v1.0-ONNX` (https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), revision `1939ad2a8e416c0acfeecc08a694d14ef25f2231`, an ONNX export of Kokoro-82M by hexgrad (https://huggingface.co/hexgrad/Kokoro-82M).
- Voices of the model used: `af_heart`, `af_bella`, `am_michael`, `am_fenrir`, `bf_emma`.
- Licence of the model and its voices: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0.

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
