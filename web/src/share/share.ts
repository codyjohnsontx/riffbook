// Sharing one tab by link: the owner's two requests, and the one request the
// shared tab page makes, which the dialog also uses to see whether a link
// works. No React here.
//
// A link's token is all it takes to read the tab, so it goes into the request
// paths below and into the link, and nowhere else: not into an error and not
// into the console.
import { api, ApiError } from '../app/api.ts';
import type { TabFile } from '../app/api.ts';

/** What GET /api/shared/{token} answers: the title, the format's name and the file in base64. */
type SharedReply = { title: string; format: string; content: string };

export type SharedTab = { title: string; file: TabFile };

function isSharedReply(value: unknown): value is SharedReply {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const reply = value as Record<string, unknown>;
  return typeof reply.title === 'string' && typeof reply.format === 'string' && typeof reply.content === 'string';
}

/** The bytes of a base64 text. Throws when the text is not base64. */
function bytesOf(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) {
    bytes[at] = binary.charCodeAt(at);
  }
  return bytes;
}

/**
 * Makes the tab's share link and returns its token. A tab has one link at a
 * time, so asking again returns the same token until sharing is stopped.
 */
export async function shareTab(tabId: string, signal?: AbortSignal): Promise<string> {
  const answer = (await api(`/api/tabs/${encodeURIComponent(tabId)}/share`, { method: 'POST', signal })) as
    | { token?: unknown }
    | null
    | undefined;
  if (typeof answer?.token !== 'string' || answer.token === '') {
    throw new Error('The API did not answer with a share link');
  }
  return answer.token;
}

/** Ends the tab's share link for good. Sharing again makes a new one. */
export async function stopSharing(tabId: string): Promise<void> {
  await api(`/api/tabs/${encodeURIComponent(tabId)}/share`, { method: 'DELETE' });
}

/**
 * Whether a link works, by asking for the tab it shows. Unknown when the API
 * could not say.
 */
export async function linkState(token: string): Promise<'works' | 'ended' | 'unknown'> {
  try {
    const answer = await api(`/api/shared/${encodeURIComponent(token)}`);
    return isSharedReply(answer) ? 'works' : 'unknown';
  } catch (error) {
    return error instanceof ApiError && error.status === 404 ? 'ended' : 'unknown';
  }
}

/** The address that opens the shared tab page for a token. */
export function shareAddress(token: string) {
  return `${location.origin}/s/${encodeURIComponent(token)}`;
}

/**
 * Loads the one tab a share link shows. It needs no sign-in. An unknown or
 * stopped link is an ApiError with status 404.
 */
export async function loadSharedTab(token: string, signal: AbortSignal): Promise<SharedTab> {
  const answer = await api(`/api/shared/${encodeURIComponent(token)}`, { signal });
  if (!isSharedReply(answer)) {
    throw new Error('The API did not answer with a shared tab');
  }
  return { title: answer.title, file: { bytes: bytesOf(answer.content), format: answer.format } };
}
