/** What the sign-in page puts on the address it sends the person back to. */
export interface AuthCallback {
  code?: string;
  accessToken?: string;
  refreshToken?: string;
  error?: string;
}

function readParams(part: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of part.split('&')) {
    if (!pair) continue;
    const i = pair.indexOf('=');
    const key = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
    const value = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    out[key] = value;
  }
  return out;
}

/**
 * Reads axon://auth-callback?code=... (the safer "code" way) or axon://auth-callback#access_token=...
 * (the tokens way), and any error the provider sent back.
 */
export function parseAuthCallback(url: string): AuthCallback {
  const hashAt = url.indexOf('#');
  const queryAt = url.indexOf('?');
  const query = queryAt >= 0 ? url.slice(queryAt + 1, hashAt >= 0 && hashAt > queryAt ? hashAt : undefined) : '';
  const hash = hashAt >= 0 ? url.slice(hashAt + 1) : '';
  const p = { ...readParams(query), ...readParams(hash) };
  const error = p.error_description || p.error;
  return {
    code: p.code || undefined,
    accessToken: p.access_token || undefined,
    refreshToken: p.refresh_token || undefined,
    error: error || undefined,
  };
}
