type Env = {
  /** The API's own address, for example https://riffbook-api.onrender.com. */
  API_ORIGIN: string;
};

/**
 * Forwards /api/* to the API, so the app and the API share one origin and the session cookie
 * is first-party. wrangler.jsonc sends only those paths here; everything else is a static file.
 */
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const { host, pathname, search } = new URL(request.url);
    const forwarded = new Request(new URL(pathname + search, env.API_ORIGIN), request);
    // The API builds Google's callback URL from this. It replaces any value the browser sent.
    forwarded.headers.set('X-Riffbook-Host', host);
    // The browser follows redirects itself: sign-in goes to Google and back.
    return fetch(forwarded, { redirect: 'manual' });
  },
};
