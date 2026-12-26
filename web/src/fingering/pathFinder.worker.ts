import { findFingering } from './pathFinder.ts';

self.onmessage = ({ data }: MessageEvent<Parameters<typeof findFingering>>) => {
  self.postMessage(findFingering(...data));
};
