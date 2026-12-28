import { buildModerationEmail, type ModerationContext } from '../supabase/functions/axon-verify/emails';

const ctx: ModerationContext = {
  name: 'Brian <Buyer> Otieno',
  action: 'suspend',
  reason: 'Fake orders & "test" orders from several shops',
  endsAt: '2027-01-14T10:00:00Z',
  note: 'Please read the rules <again>',
  nextAppealAt: '2027-01-08T10:00:00Z',
};

test('an action email names the action, the reason and how to ask for a review', () => {
  const m = buildModerationEmail('suspend', ctx);
  expect(m.subject).toBe('Your AXON account is suspended');
  expect(m.html).toContain('Hello Brian');
  expect(m.html).toContain('14 Jan 2027');
  expect(m.html).toContain('Fake orders &amp; &quot;test&quot; orders');
  expect(m.html).toMatch(/ask for a review/);
  expect(m.text).toContain('Fake orders & "test" orders from several shops');
  expect(m.text).toContain('14 Jan 2027');
});

test('a ban and a suspension tell the person about the 30 days, a restriction does not', () => {
  for (const kind of ['suspend', 'ban'] as const) {
    const m = buildModerationEmail(kind, { ...ctx, action: kind });
    expect(m.text).toMatch(/30 days/);
    expect(m.text).toMatch(/same email address or phone number is banned too/);
  }
  const r = buildModerationEmail('restrict', { ...ctx, action: 'restrict', endsAt: null });
  expect(r.subject).toBe('Your AXON account is restricted');
  expect(r.text).not.toMatch(/30 days/);
  expect(r.text).toMatch(/only see this notice, download your data and ask for a review/);
  const b = buildModerationEmail('ban', { ...ctx, action: 'ban', endsAt: null });
  expect(b.subject).toBe('Your AXON account is banned');
  expect(b.text).toMatch(/until the Axon group lifts the ban/);
});

test('"lifted" says the account is open, and says so differently when a review was granted', () => {
  const plain = buildModerationEmail('lifted', { ...ctx, note: '' });
  expect(plain.subject).toBe('Your AXON account is open again');
  expect(plain.html).not.toContain('What the team wrote');
  const granted = buildModerationEmail('lifted', { ...ctx, granted: true });
  expect(granted.subject).toBe('Your AXON review was granted');
  expect(granted.html).toContain('What the team wrote: Please read the rules &lt;again&gt;');
});

test('a refused review says the action stays, the reason on record, and when to ask again', () => {
  const m = buildModerationEmail('review_denied', ctx);
  expect(m.subject).toBe('About your AXON request for a review');
  expect(m.html).toContain('Your account stays suspended.');
  expect(m.html).toContain('08 Jan 2027');
  expect(m.text).toContain('The reason on record: Fake orders & "test" orders from several shops');
  const noDate = buildModerationEmail('review_denied', { ...ctx, nextAppealAt: null });
  expect(noDate.text).toMatch(/after 7 days/);
});

test('every one is safe, plain, has the spam reminder and no emoji', () => {
  for (const kind of ['restrict', 'suspend', 'ban', 'lifted', 'review_denied'] as const) {
    const m = buildModerationEmail(kind, { ...ctx, action: kind === 'lifted' || kind === 'review_denied' ? 'ban' : kind });
    expect(m.html).not.toContain('<Buyer>');
    expect(m.html).not.toContain('<again>');
    expect(m.html).toContain('Check your spam folder.');
    expect(m.html).toContain('Not spam');
    expect(m.text).toContain('Check your spam folder.');
    expect(/\p{Extended_Pictographic}/u.test(m.html + m.text + m.subject)).toBe(false);
    expect(m.html).not.toMatch(/Patrick/);
  }
});
