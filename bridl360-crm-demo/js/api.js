/* Talks to the Bridl360 CRM API (same origin, via dev-server.mjs or a production proxy).
   The access token lives only in memory; the refresh token is an httpOnly cookie the page can't read. */
const API = (() => {
  let token = null;
  let refreshing = null;
  let onSignedOut = () => {};

  class ApiError extends Error {
    constructor(status, body) {
      super(body?.message ? (Array.isArray(body.message) ? body.message.join(' ') : body.message) : `Request failed (${status})`);
      this.status = status;
      this.body = body;
    }
  }

  // One refresh at a time: the server rotates the token on every use and treats a
  // reused one as theft, so parallel 401s must share a single refresh.
  function refresh() {
    refreshing ??= fetch('/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) { token = null; return null; }
        const s = await r.json();
        token = s.accessToken;
        return s;
      })
      .catch(() => null)
      .finally(() => { refreshing = null; });
    return refreshing;
  }

  const NO_REFRESH = /^\/v1\/auth\/(login|refresh|logout|forgot|reset)/;

  async function req(method, url, body, { retry = true, headers = {}, blob = false } = {}) {
    const init = { method, credentials: 'same-origin', headers: { ...headers } };
    if (token) init.headers.authorization = `Bearer ${token}`;
    // A Blob or File is sent as it is (its type comes from headers); anything else as JSON.
    if (body instanceof Blob) init.body = body;
    else if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    let r;
    try { r = await fetch(url, init); }
    catch { throw new ApiError(0, { message: 'Cannot reach the server. Check your connection.' }); }
    // A 401 from sign-in itself means wrong details, not an expired session.
    if (r.status === 401 && retry && !NO_REFRESH.test(url)) {
      if (await refresh()) return req(method, url, body, { retry: false, headers, blob });
      onSignedOut();
      throw new ApiError(401, { message: 'Your session ended. Please sign in again.' });
    }
    if (blob && r.ok) return r.blob();
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(r.status, data);
    return data;
  }

  const qs = (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, v instanceof Date ? v.toISOString() : String(v));
    const s = p.toString();
    return s ? `?${s}` : '';
  };

  return {
    ApiError,
    onSignedOut(fn) { onSignedOut = fn; },
    get signedIn() { return !!token; },
    /** Restores a session from the refresh cookie, if there is one. */
    resume: refresh,
    async login(email, password) {
      const s = await req('POST', '/v1/auth/login', { email, password }, { retry: false });
      token = s.accessToken;
      return s;
    },
    /** Starts the session the server just issued (after choosing or changing a password). */
    useSession(s) { token = s.accessToken; return s; },
    async logout() {
      try { await req('POST', '/v1/auth/logout', undefined, { retry: false }); } finally { token = null; }
    },
    get: (url, q = {}) => req('GET', url + qs(q)),
    post: (url, body, opts) => req('POST', url, body, opts),
    patch: (url, body) => req('PATCH', url, body),
    del: (url) => req('DELETE', url),
    /** Sends a file as the raw request body. */
    put: (url, file, headers = {}) => req('PUT', url, file, { headers }),
    /** Downloads a file (with the session) as a Blob. */
    blob: (url) => req('GET', url, undefined, { blob: true }),
  };
})();
