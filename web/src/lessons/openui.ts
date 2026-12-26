// The one place that imports OpenUI. Everything else in this folder takes
// OpenUI from here, so the debugging widget is always switched off first.
import './no-devtools.ts';

export { createLibrary, createParser, defineComponent, Renderer } from '@openuidev/react-lang';
export type { OpenUIError } from '@openuidev/react-lang';
