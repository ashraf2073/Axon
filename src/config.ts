// =====================================================================
// AXON settings. This is the only file you need to edit before building.
//
// 1. Open your Supabase project > Project Settings > API.
// 2. Copy the "Project URL" into SUPABASE_URL.
// 3. Copy the "anon" key (or the "publishable" key) into SUPABASE_ANON_KEY.
//
// The anon/publishable key is designed to be public. It is safe inside
// the app because the security rules in supabase/schema.sql protect the
// data. NEVER put the "service_role" or "secret" key here.
//
// Builds on a computer or on GitHub can also set these two names as
// environment variables instead of editing this file:
//   EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY
// =====================================================================

const PLACEHOLDER_URL = 'https://YOUR-PROJECT-REF.supabase.co';
const PLACEHOLDER_KEY = 'YOUR-ANON-OR-PUBLISHABLE-KEY';

/**
 * Cleans the Project URL however it was pasted: spaces, quotes, a missing https://, a slash at
 * the end, or a path such as /rest/v1/ after the address. Supabase answers "Invalid path
 * specified in request URL" to any of those, so only the plain address is kept.
 */
export function cleanSupabaseUrl(raw: string | undefined): string {
  let u = (raw ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  const m = u.match(/^(https?:\/\/[^/?#\s]+)/i);
  return m ? m[1] : u.replace(/\/+$/, '');
}

/** Removes the spaces, quotes and line breaks that sneak in when a key is pasted. */
export function cleanSupabaseKey(raw: string | undefined): string {
  return (raw ?? '').replace(/["'\s]+/g, '');
}

export const SUPABASE_URL: string = cleanSupabaseUrl(process.env.EXPO_PUBLIC_SUPABASE_URL) || PLACEHOLDER_URL;
export const SUPABASE_ANON_KEY: string = cleanSupabaseKey(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) || PLACEHOLDER_KEY;

export const IS_CONFIGURED =
  SUPABASE_URL !== PLACEHOLDER_URL && SUPABASE_ANON_KEY !== PLACEHOLDER_KEY;

/**
 * Where the download page publishes latest.json (the newest build number and its APK link). The app
 * reads it to tell people an update is ready. The first address that answers is used.
 */
export const UPDATE_URLS: string[] = [
  process.env.EXPO_PUBLIC_UPDATE_URL?.trim() || 'https://ashraf2073.github.io/axon-erp/latest.json',
  'https://axon-erp-5va3.onrender.com/latest.json',
].filter(Boolean);

/** Storage bucket created by supabase/schema.sql. */
export const IMAGE_BUCKET = 'axon-images';

/** Private storage bucket for verification photos and documents (created by supabase/schema.sql). */
export const VERIFY_BUCKET = 'axon-verification';

/** Name of the Supabase Edge Function that sends the verification emails. */
export const VERIFY_FUNCTION = 'axon-verify';
export const WALKIN_FUNCTION = 'axon-walkin';
export const PUSH_FUNCTION = 'axon-push';

/** Days the team has to answer a verification request, and the wait before asking again. */
export const VERIFY_DAYS = 30;

/** Where the sign-in page sends the person back to the app. Matches "scheme" in app.json. */
export const AUTH_REDIRECT = 'axon://auth-callback';

export const APP_VERSION = '1.0.0';

/** Contact details shown on the Contact and About pages. */
export const CONTACT = {
  studio: 'Tribridge Studios',
  founder: 'Ashraf Abdalla',
  instagramHandle: '@tribridge_studios',
  instagramUrl: 'https://www.instagram.com/tribridge_studios',
  whatsappDisplay: '+254 759 858 428',
  whatsappUrl: 'https://wa.me/254759858428',
  phoneDisplay: '+254 759 858 428',
  phoneUrl: 'tel:+254759858428',
  email: 'servicestribridge@gmail.com',
  emailUrl: 'mailto:servicestribridge@gmail.com',
  websiteDisplay: 'ashrafabdalla.onrender.com',
  websiteUrl: 'https://ashrafabdalla.onrender.com',
} as const;
