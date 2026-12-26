/** What the download page publishes in latest.json after every build. */
export interface LatestBuild {
  versionCode: number;
  version: string;
  apkUrl: string;
  notes: string;
}

/** Reads latest.json and keeps it only if it is complete and safe to open (https, a .apk file). */
export function parseLatest(raw: unknown): LatestBuild | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const versionCode = Number(r.versionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1) return null;
  if (typeof r.apkUrl !== 'string') return null;
  let url: URL;
  try {
    url = new URL(r.apkUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.pathname.toLowerCase().endsWith('.apk')) return null;
  return {
    versionCode,
    version: typeof r.version === 'string' ? r.version.slice(0, 20) : '',
    apkUrl: url.toString(),
    notes: typeof r.notes === 'string' ? r.notes.slice(0, 400) : '',
  };
}

/** True when the published build is newer than the one on this phone. */
export function isNewer(latest: LatestBuild, installedCode: number): boolean {
  return Number.isFinite(installedCode) && installedCode > 0 && latest.versionCode > installedCode;
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** Asks each address in turn and returns the first good answer. Never throws: no signal means no notice. */
export async function fetchLatest(urls: string[], fetchFn: FetchLike = fetch as unknown as FetchLike, timeoutMs = 8000): Promise<LatestBuild | null> {
  for (const url of urls) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchFn(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { signal: ctrl.signal });
      if (!res.ok) continue;
      const latest = parseLatest(await res.json());
      if (latest) return latest;
    } catch {
      // try the next address
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
