// Pure helpers for the push function: no network here, so they are tested directly.

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/** Reads the FIREBASE_SERVICE_ACCOUNT secret (the whole key file the Firebase website gives you). */
export function parseServiceAccount(raw: string | undefined | null): ServiceAccount | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  const project_id = typeof j.project_id === 'string' ? j.project_id.trim() : '';
  const client_email = typeof j.client_email === 'string' ? j.client_email.trim() : '';
  // a key pasted through some forms arrives with the line breaks written as \n
  const private_key = typeof j.private_key === 'string' ? j.private_key.replace(/\\n/g, '\n').trim() : '';
  if (!project_id || !client_email || !/-----BEGIN PRIVATE KEY-----/.test(private_key)) return null;
  return { project_id, client_email, private_key };
}

export interface PushTarget {
  title: string;
  body: string;
  conversation_id: string;
  store_id: string;
  role: 'owner' | 'customer';
}

/**
 * One message for one phone, set up so Android shows it straight away: high priority, its own
 * "chat" channel (made by the app with the highest importance), a sound, and one notification for each
 * chat that always shows the newest message.
 */
export function buildMessage(token: string, t: PushTarget): Record<string, unknown> {
  const tag = `chat-${t.conversation_id}`;
  return {
    message: {
      token,
      notification: { title: t.title, body: t.body },
      data: { type: 'chat', conversation_id: t.conversation_id, store_id: t.store_id, role: t.role, title: t.title },
      android: {
        priority: 'HIGH',
        ttl: '86400s',
        collapse_key: tag,
        notification: {
          channel_id: 'chat',
          tag,
          sound: 'default',
          default_vibrate_timings: true,
          default_light_settings: true,
          notification_priority: 'PRIORITY_MAX',
          visibility: 'PUBLIC',
        },
      },
    },
  };
}

/** True when Firebase says this phone no longer exists (the app was removed), so its token can be forgotten. */
export function isDeadToken(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  return /UNREGISTERED|registration token is not a valid|INVALID_ARGUMENT.*token/i.test(bodyText);
}

const b64url = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const text64 = (o: unknown): string => b64url(new TextEncoder().encode(JSON.stringify(o)));

function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** The signed request Google exchanges for a short-lived access token (RS256). */
export async function signAssertion(sa: ServiceAccount, tokenUrl: string, nowSeconds: number): Promise<string> {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: tokenUrl,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
  const input = `${text64(header)}.${text64(claims)}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input) as Uint8Array<ArrayBuffer>));
  return `${input}.${b64url(sig)}`;
}
