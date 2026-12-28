import { dueEmails, type DueRow } from '../supabase/functions/axon-verify/due';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86400000).toISOString();
const row = (id: string, over: Partial<DueRow> = {}): DueRow => ({
  id,
  user_id: id,
  created_at: ago(10),
  ends_at: null,
  lifted_at: null,
  lifted_note: '',
  emailed_at: ago(10),
  emailed_lifted_at: null,
  ...over,
});
const due = (rows: DueRow[]) => dueEmails(rows, NOW).map((d) => `${d.id}:${d.event}${d.ran_out ? ':ran-out' : ''}`);

test('an action that ran out on its date owes one "open again" email', () => {
  expect(due([row('a', { ends_at: ago(1) })])).toEqual(['a:lifted:ran-out']);
  expect(due([row('a', { ends_at: ago(1), emailed_lifted_at: ago(0) })])).toEqual([]);
});

test('an email that failed is retried, for a new action and for a lifted one', () => {
  expect(due([row('a', { created_at: ago(1), emailed_at: null })])).toEqual(['a:imposed']);
  expect(due([row('a', { lifted_at: ago(1), lifted_note: 'Lifted by the AXON team' })])).toEqual(['a:lifted']);
});

test('nothing is sent for old history, for a replaced action, or while the account is still locked', () => {
  expect(due([row('a', { created_at: ago(30), emailed_at: null })])).toEqual([]);
  expect(due([row('a', { ends_at: ago(30) })])).toEqual([]);
  expect(due([row('a', { lifted_at: ago(1), lifted_note: 'Replaced by a ban' })])).toEqual([]);
  expect(due([row('a', { ends_at: ago(1) }), row('b', { user_id: 'a' })])).toEqual([]);
});
