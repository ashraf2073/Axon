import { buildMessage, isDeadToken, parseServiceAccount } from '../supabase/functions/axon-push/push';

const KEY = '-----BEGIN PRIVATE KEY-----\nMIIBVQIBADANBgkqhkiG9w0BAQEFAASCAT8wggE7AgEAAkEA\n-----END PRIVATE KEY-----\n';
const file = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'service_account', project_id: 'axon-1', client_email: 'push@axon-1.iam.gserviceaccount.com', private_key: KEY, ...over });

describe('the Firebase key secret', () => {
  test('the file from Firebase is accepted as pasted', () => {
    expect(parseServiceAccount(file())).toEqual({ project_id: 'axon-1', client_email: 'push@axon-1.iam.gserviceaccount.com', private_key: KEY.trim() });
  });
  test('line breaks that arrived written out as \\n are put back', () => {
    const flat = file({ private_key: KEY.replace(/\n/g, '\\n') }).replace(/\\\\n/g, '\\n');
    expect(parseServiceAccount(flat)?.private_key).toContain('\n');
  });
  test('an empty, broken or incomplete secret is the same as not set up', () => {
    for (const bad of [undefined, null, '', '   ', 'not json', '{}', file({ project_id: '' }), file({ client_email: 5 }), file({ private_key: 'abc' })]) {
      expect(parseServiceAccount(bad as string)).toBeNull();
    }
  });
});

describe('the notification', () => {
  const t = { title: 'Chris (Green Farm)', body: 'Is the milk fresh?', conversation_id: 'c1', store_id: 's1', role: 'owner' as const };
  const m = buildMessage('tok', t).message as Record<string, any>;
  test('goes to one phone with the sender and the words', () => {
    expect(m.token).toBe('tok');
    expect(m.notification).toEqual({ title: t.title, body: t.body });
  });
  test('is high priority, on its own channel, with sound, so Android does not bury it', () => {
    expect(m.android.priority).toBe('HIGH');
    expect(m.android.notification).toMatchObject({
      channel_id: 'chat', sound: 'default', notification_priority: 'PRIORITY_MAX', default_vibrate_timings: true,
    });
  });
  test('replaces the earlier one of the same chat and carries what is needed to open it', () => {
    expect(m.android.notification.tag).toBe('chat-c1');
    expect(m.android.collapse_key).toBe('chat-c1');
    expect(m.data).toMatchObject({ type: 'chat', conversation_id: 'c1', store_id: 's1', role: 'owner' });
    for (const v of Object.values(m.data)) expect(typeof v).toBe('string');
  });
});

describe('phones that are gone', () => {
  test('are recognised so their tokens can be dropped', () => {
    expect(isDeadToken(404, '')).toBe(true);
    expect(isDeadToken(400, '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}')).toBe(true);
    expect(isDeadToken(400, 'The registration token is not a valid FCM registration token')).toBe(true);
  });
  test('a temporary problem never costs anyone their token', () => {
    expect(isDeadToken(500, 'UNREGISTERED')).toBe(false);
    expect(isDeadToken(401, '')).toBe(false);
    expect(isDeadToken(429, '')).toBe(false);
    expect(isDeadToken(400, 'Request contains an invalid argument: body too long')).toBe(false);
  });
});
