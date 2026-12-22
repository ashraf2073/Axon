import { parseAuthCallback } from '../src/lib/authUrl';
import { daysBetween, formatDistance } from '../src/lib/format';
import { buildEmail, escapeHtml, mailDate } from '../supabase/functions/axon-verify/emails';

describe('the sign-in callback address', () => {
  test('reads the code way and the tokens way', () => {
    expect(parseAuthCallback('axon://auth-callback?code=abc123')).toEqual({ code: 'abc123' });
    expect(parseAuthCallback('axon://auth-callback#access_token=a.b.c&refresh_token=r1&token_type=bearer')).toEqual({
      accessToken: 'a.b.c',
      refreshToken: 'r1',
    });
  });

  test('reads an error the provider sends back, in plain words', () => {
    expect(parseAuthCallback('axon://auth-callback?error=access_denied&error_description=User+said+no%21').error).toBe('User said no!');
    expect(parseAuthCallback('axon://auth-callback#error=server_error').error).toBe('server_error');
    expect(parseAuthCallback('axon://auth-callback')).toEqual({});
  });
});

describe('distance and days', () => {
  test('short distances are in metres, longer in kilometres', () => {
    expect(formatDistance(0.004)).toBe('10 m');
    expect(formatDistance(0.46)).toBe('460 m');
    expect(formatDistance(2.46)).toBe('2.5 km');
    expect(formatDistance(12.6)).toBe('13 km');
    expect(formatDistance(Number.NaN)).toBe('');
  });

  test('days are counted up and never go below zero', () => {
    expect(daysBetween('2026-01-01T00:00:00Z', '2026-01-31T00:00:00Z')).toBe(30);
    expect(daysBetween('2026-01-01T00:00:00Z', '2026-01-01T06:00:00Z')).toBe(1);
    expect(daysBetween('2026-02-01T00:00:00Z', '2026-01-01T00:00:00Z')).toBe(0);
  });
});

describe('the verified tick emails', () => {
  const ctx = {
    ownerName: 'Amina Owner',
    storeName: 'Mama <Njeri> Farm',
    submittedAt: '2027-01-05T09:00:00.000Z',
    nextTryAt: '2027-02-04T09:00:00.000Z',
    note: 'Photo of the permit was dark & blurry',
  };

  test('dates are written the same way the database writes them', () => {
    expect(mailDate('2027-01-05T09:00:00.000Z')).toBe('05 Jan 2027');
    expect(mailDate('nonsense')).toBe('');
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  test('"submitted" says the request is with the Axon group and states the 30-day rule', () => {
    const m = buildEmail('submitted', ctx);
    expect(m.subject).toMatch(/request is in/);
    expect(m.html).toContain('Axon group');
    expect(m.html).toContain('within 30 days');
    expect(m.html).toContain('04 Feb 2027');
    expect(m.text).toContain('04 Feb 2027');
    expect(m.html).toContain('Hello Amina');
  });

  test('"approved" tells the owner the tick appears by itself', () => {
    const m = buildEmail('approved', { ...ctx, note: '' });
    expect(m.subject).toMatch(/verified/i);
    expect(m.text).toMatch(/shows on its own/);
    expect(m.html).not.toContain('A note from the team');
  });

  test('"rejected" is kind, gives the reason, and says when to try again', () => {
    const m = buildEmail('rejected', ctx);
    expect(m.html).toContain('Not this time');
    expect(m.html).toContain('dark &amp; blurry');
    expect(m.html).toContain('04 Feb 2027');
    expect(m.text).toContain('dark & blurry');
  });

  test('a shop name with markup can not inject markup into the email, and no emoji is used', () => {
    for (const kind of ['submitted', 'approved', 'rejected'] as const) {
      const m = buildEmail(kind, ctx);
      expect(m.html).not.toContain('<Njeri>');
      expect(m.html).toContain('Mama &lt;Njeri&gt; Farm');
      expect(/\p{Extended_Pictographic}/u.test(m.html + m.text + m.subject)).toBe(false);
    }
  });

  test('the tick emails remind people to check spam and mark the email as not spam', () => {
    for (const kind of ['submitted', 'approved', 'rejected'] as const) {
      const m = buildEmail(kind, ctx);
      expect(m.html).toContain('Check your spam folder.');
      expect(m.html).toContain('Not spam');
      expect(m.text).toContain('Check your spam folder.');
      expect(m.html).not.toMatch(/Patrick/);
    }
  });
});
