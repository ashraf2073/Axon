/** The admin passcode is locked to the first phone that runs the admin app. */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));

import { supabase } from '../../src/lib/supabase';
import { ADMIN_CODE, as, startServer, stopServer } from './client';

beforeAll(startServer, 60000);
afterAll(stopServer);

type Res = { ok: boolean; error?: string; data?: { device?: string } };
const call = async (action: string, phone: string | null, code = ADMIN_CODE, fn = 'axon_admin') => {
  as.phone = phone;
  const { data, error } = await supabase.rpc(fn, { p_code: code, p_action: action, p_args: {} });
  as.phone = null;
  if (error) throw new Error(error.message);
  return data as Res;
};

let key = '';

test('before any phone is set, the passcode alone works, and a lost reply locks nobody out', async () => {
  expect(await call('login', null)).toMatchObject({ ok: true });
  // a key was sent but never arrived: it is not kept
  expect((await call('pair', null)).data?.device).toMatch(/^[0-9a-f]{64}$/);
  expect(await call('login', null)).toMatchObject({ ok: true });
  // the next key arrives, and using it once makes this the admin phone
  key = (await call('pair', null)).data!.device!;
  expect(await call('login', key)).toMatchObject({ ok: true });
});

test('after that, other phones are turned away even with the right passcode', async () => {
  for (const fn of ['axon_admin', 'axon_admin_moderate', 'axon_admin_chat', 'axon_admin_verify', 'axon_admin_reviews']) {
    const action = fn === 'axon_admin' ? 'stats' : 'list_appeals';
    expect(await call(action, null, ADMIN_CODE, fn)).toEqual({ ok: false, error: 'other_phone' });
    expect(await call(action, 'f'.repeat(64), ADMIN_CODE, fn)).toEqual({ ok: false, error: 'other_phone' });
  }
  // and they cannot take the lock over
  expect(await call('pair', null)).toEqual({ ok: false, error: 'other_phone' });
});

test('strangers guessing cannot lock the admin phone out', async () => {
  for (let i = 0; i < 60; i++) await call('login', null, `guess-${i}`);
  expect(await call('login', key)).toMatchObject({ ok: true });
  expect(await call('pair', key)).toEqual({ ok: true });
  expect((await call('stats', key)).ok).toBe(true);
  // the admin phone still has the usual limit on wrong tries
  expect(await call('login', key, 'wrong-passcode')).toEqual({ ok: false, error: 'bad_code' });
});
