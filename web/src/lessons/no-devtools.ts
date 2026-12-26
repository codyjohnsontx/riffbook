// OpenUI's React package, in a development build, adds a debugging widget to
// the page and downloads it from a public CDN. Riffbook asks no other site
// for anything, so the widget is switched off here: the package skips it
// when this mark is already set. openui.ts loads this file before the
// package. vite.config.ts also points the widget's own package at
// no-devtools-widget.ts, so the download cannot happen even if the mark is
// ever renamed. A production build never contained the widget.
(globalThis as Record<symbol, unknown>)[Symbol.for('openui.devtools.autoMount')] = true;
