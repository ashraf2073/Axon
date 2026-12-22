import * as WebBrowser from 'expo-web-browser';
import { AUTH_REDIRECT, SUPABASE_ANON_KEY, SUPABASE_URL } from '../config';
import { parseAuthCallback } from '../lib/authUrl';
import { AppError, friendly } from '../lib/errors';
import { supabase } from '../lib/supabase';

export type SocialProvider = 'tribridge' | 'google';

export const PROVIDER_LABEL: Record<SocialProvider, string> = { tribridge: 'TriBridge', google: 'Google' };

/** The names Supabase knows them by. TriBridge is a custom provider set up in the dashboard. */
const PROVIDER_ID = { tribridge: 'custom:tribridge', google: 'google' } as const;

WebBrowser.maybeCompleteAuthSession();

export interface EnabledProviders {
  tribridge: boolean;
  google: boolean;
}

let cached: Promise<EnabledProviders> | null = null;

/**
 * Which sign-in buttons to show. The TriBridge button always shows. The Google button shows only once
 * Google is switched on in Supabase, so nobody taps a button that cannot work yet.
 */
export function getEnabledProviders(): Promise<EnabledProviders> {
  if (!cached) {
    cached = (async () => {
      try {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { external?: Record<string, boolean> };
        return { tribridge: true, google: body.external?.google === true };
      } catch {
        cached = null; // try again next time, for example once the phone is back online
        return { tribridge: true, google: false };
      }
    })();
  }
  return cached;
}

/**
 * Opens the provider's sign-in page in the phone's browser and, when it sends the person back, starts
 * the login. Returns false if the person closed the page without finishing.
 */
export async function signInWithProvider(provider: SocialProvider): Promise<boolean> {
  const name = PROVIDER_LABEL[provider];
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: PROVIDER_ID[provider],
    options: { redirectTo: AUTH_REDIRECT, skipBrowserRedirect: true },
  });
  if (error || !data?.url) throw new AppError(error ? friendly(error) : `Could not start ${name} sign-in.`);

  const result = await WebBrowser.openAuthSessionAsync(data.url, AUTH_REDIRECT);
  if (result.type !== 'success') return false;

  const back = parseAuthCallback(result.url);
  if (back.error) {
    throw new AppError(
      /not enabled|unsupported provider|provider is not/i.test(back.error)
        ? `Sign in with ${name} is not switched on yet.`
        : back.error,
    );
  }
  if (back.code) {
    const r = await supabase.auth.exchangeCodeForSession(back.code);
    if (r.error) throw new AppError(friendly(r.error));
  } else if (back.accessToken && back.refreshToken) {
    const r = await supabase.auth.setSession({ access_token: back.accessToken, refresh_token: back.refreshToken });
    if (r.error) throw new AppError(friendly(r.error));
  } else {
    throw new AppError(`${name} did not finish signing you in. Please try again.`);
  }
  return true;
}
