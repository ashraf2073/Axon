/**
 * Version 2 of the database rules (shops near me, the free verified tick, sign in with TriBridge),
 * run for real against supabase/schema.sql. Run with: npm run test:contract
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as account from '../../src/api/account';
import * as customer from '../../src/api/customer';
import * as owner from '../../src/api/owner';
import type { Store } from '../../src/types';
import { ADMIN_CODE, as, signup, sql, startServer, stopServer } from './client';
import * as adminApi from './adminApi';

const CODE = ADMIN_CODE;
const NAIROBI = { lat: -1.2864, lng: 36.8172 };

let o1: string;
let o2: string;
let c1: string;
let maji: Store;
let karibu: Store;
let westlands: Store;
let mombasa: Store;
let noPin: Store;

const act = (id: string | null, ip = '10.0.0.1') => {
  as.user = id;
  as.ip = ip;
};
const base = { description: '', location: '', phone: '', currency: 'KES' as const, payment_info: '' };
const shop = (name: string, extra: Partial<owner.StoreInput> = {}): owner.StoreInput => ({ ...base, name, kind: 'shop', ...extra });
const item = (name: string, category = 'General', active = true): owner.ProductInput => ({
  name, category, kind: 'good', description: '', unit: 'piece', price: 100, cost: 60, stock: 20,
  track_stock: true, low_alert: 5, image_url: null, active,
});

/** Puts files into the private bucket the way the app's uploads do, and returns their paths. */
async function upload(ownerId: string, storeId: string, tag: string, n: number): Promise<string[]> {
  const names = Array.from({ length: n }, (_, i) => `${ownerId}/${storeId}/${tag}${i + 1}.jpg`);
  for (const name of names) {
    await sql("insert into storage.objects (bucket_id, name, owner) values ('axon-verification', $1, $2)", [name, ownerId]);
  }
  return names;
}
const send = async (store: Store, tag: string, over: Partial<owner.VerificationInput> = {}) =>
  owner.requestVerification({
    storeId: store.id,
    docType: 'business_certificate',
    note: 'We sell water',
    photos: await upload(store.owner_id, store.id, `${tag}-photo`, 2),
    docs: await upload(store.owner_id, store.id, `${tag}-doc`, 1),
    ...over,
  });
const backdate = (id: string, days: number) =>
  sql("update axon_verifications set submitted_at = now() - ($2 || ' days')::interval where id = $1", [id, String(days)]);

beforeAll(async () => {
  await startServer();
  o1 = await signup('owner', 'owner1@shop.test', 'Olivia Owner');
  o2 = await signup('owner', 'owner2@shop.test', 'Other Owner');
  c1 = await signup('customer', 'cust1@x.test', 'Chris Customer');
  act(o1);
  maji = await owner.createStore(o1, shop('Maji Safi Water Depot', { lat: -1.2921, lng: 36.8219, located_at: new Date().toISOString() }));
  karibu = await owner.createStore(o1, shop('Karibu Supermarket', { lat: -1.3, lng: 36.78 }));
  westlands = await owner.createStore(o1, shop('Westlands Fresh Supermarket', { lat: -1.267, lng: 36.811 }));
  mombasa = await owner.createStore(o1, shop('Mombasa Water Depot', { lat: -4.0435, lng: 39.6682 }));
  noPin = await owner.createStore(o1, shop('No Pin Water Shop'));
  await owner.saveProduct(westlands.id, item('Drinking water 5L', 'Drinks'));
  await owner.saveProduct(westlands.id, item('Bread', 'Bakery'));
  await owner.saveProduct(karibu.id, item('Mineral water', 'Drinks', false));
  await owner.saveProduct(noPin.id, item('Water 1L', 'Drinks'));
}, 90000);
afterAll(stopServer);

describe('shops near me', () => {
  test('a search lists matching businesses, nearest first, with distances', async () => {
    act(c1);
    const water = await customer.searchNearby('water', NAIROBI.lat, NAIROBI.lng, 50);
    expect(water.map((s) => s.name)).toEqual(['Maji Safi Water Depot', 'Westlands Fresh Supermarket']);
    expect(water[0].distance_km).toBeGreaterThan(0.5);
    expect(water[0].distance_km).toBeLessThan(1);
    expect(water[1].distance_km).toBeGreaterThan(2);
    expect(water[1].distance_km).toBeLessThan(3);
    expect(water[1].matches).toEqual(['Drinking water 5L']);

    const markets = await customer.searchNearby('supermarket', NAIROBI.lat, NAIROBI.lng, 50);
    expect(markets.map((s) => s.name)).toEqual(['Westlands Fresh Supermarket', 'Karibu Supermarket']);
  });

  test('the radius limits the list, and an empty search lists every pinned business in range', async () => {
    act(c1);
    const close = await customer.searchNearby('supermarket', NAIROBI.lat, NAIROBI.lng, 3);
    expect(close.map((s) => s.name)).toEqual(['Westlands Fresh Supermarket']);
    const all = await customer.searchNearby('', NAIROBI.lat, NAIROBI.lng, 50);
    expect(all.map((s) => s.name)).toEqual(['Maji Safi Water Depot', 'Westlands Fresh Supermarket', 'Karibu Supermarket']);
    const wide = await customer.searchNearby('', NAIROBI.lat, NAIROBI.lng, 2000);
    expect(wide.map((s) => s.name)).toContain('Mombasa Water Depot');
    expect(wide.map((s) => s.name)).not.toContain('No Pin Water Shop');
  });

  test('every word must match, hidden items do not count, and a bad position is refused', async () => {
    act(c1);
    expect(await customer.searchNearby('water bread', NAIROBI.lat, NAIROBI.lng, 50)).toHaveLength(1);
    expect(await customer.searchNearby('water spaceship', NAIROBI.lat, NAIROBI.lng, 50)).toHaveLength(0);
    // Karibu only has a hidden "Mineral water" item
    expect((await customer.searchNearby('mineral', NAIROBI.lat, NAIROBI.lng, 50)).map((s) => s.name)).toEqual([]);
    await expect(customer.searchNearby('water', 123, 36, 50)).rejects.toThrow(/location is not valid/);
    act(null);
    await expect(customer.searchNearby('water', NAIROBI.lat, NAIROBI.lng, 50)).rejects.toThrow();
  });

  test('an owner saves a pin, and a pin outside the globe is refused', async () => {
    act(o1);
    const moved = await owner.updateStore(noPin.id, { lat: -1.29, lng: 36.82, located_at: new Date().toISOString() });
    expect(moved.lat).toBeCloseTo(-1.29);
    await expect(owner.updateStore(noPin.id, { lat: 120, lng: 10 })).rejects.toThrow();
    await expect(owner.updateStore(noPin.id, { lat: 10, lng: null })).rejects.toThrow();
  });
});

describe('the verified tick', () => {
  test('an owner can never switch the tick on for themselves', async () => {
    act(o1);
    await expect(owner.updateStore(maji.id, { verified: true } as never)).rejects.toThrow(/permission/);
    await expect(owner.createStore(o1, { ...shop('Sneaky'), verified: true } as never)).rejects.toThrow(/permission/);
    await expect(owner.updateStore(maji.id, { verified_at: new Date().toISOString() } as never)).rejects.toThrow(/permission/);
    const [row] = await sql<{ verified: boolean }>('select verified from axon_stores where id = $1', [maji.id]);
    expect(row.verified).toBe(false);
  });

  test('requests are held to the rules: photos, proof, files that exist, and the right owner', async () => {
    act(o1);
    const photos = await upload(o1, maji.id, 'rule-photo', 2);
    const docs = await upload(o1, maji.id, 'rule-doc', 1);
    const go = (over: Partial<owner.VerificationInput>) =>
      owner.requestVerification({ storeId: maji.id, docType: 'national_id', note: '', photos, docs, ...over });

    await expect(go({ photos: photos.slice(0, 1) })).rejects.toThrow(/at least 2 clear photos/);
    await expect(go({ docs: [] })).rejects.toThrow(/business document or your ID/);
    await expect(go({ docType: 'selfie' as never })).rejects.toThrow(/Choose which document/);
    await expect(go({ photos: [...photos, ...photos, ...photos] })).rejects.toThrow(/at most 5 photos|same file/);
    await expect(go({ photos: [photos[0], photos[0]] })).rejects.toThrow(/same file/);
    await expect(go({ docs: [`${o2}/${maji.id}/stolen.jpg`] })).rejects.toThrow(/do not belong/);
    await expect(go({ docs: [`${o1}/${maji.id}/never-uploaded.jpg`] })).rejects.toThrow(/did not upload/);

    act(o2);
    await expect(go({})).rejects.toThrow(/not yours/);
    act(c1);
    await expect(go({})).rejects.toThrow(/not yours/);
    expect(await sql('select 1 from axon_verifications')).toHaveLength(0);
  });

  test('the tables behind the badge are closed to the app', async () => {
    act(o1);
    const res = await owner.getVerification(maji.id);
    expect(res).toMatchObject({ verified: false, can_apply: true, request: null });
    await expect(
      (async () => {
        const { supabase } = require('../../src/lib/supabase');
        const r = await supabase.from('axon_verifications').select('*');
        if (r.error) throw new Error(r.error.message);
      })(),
    ).rejects.toThrow(/permission/);
  });

  test('a good request is saved as waiting, and a second one is turned away with a date', async () => {
    act(o1);
    const sent = await send(maji, 'a');
    expect(new Date(sent.next_try_at).getTime() - new Date(sent.submitted_at).getTime()).toBe(30 * 86400000);
    const state = await owner.getVerification(maji.id);
    expect(state).toMatchObject({ verified: false, can_apply: false });
    expect(state.request).toMatchObject({ status: 'pending', submitted_email_sent: false, files_removed: false });
    await expect(send(maji, 'b')).rejects.toThrow(/still being considered.*ask again on \d{2} \w{3} \d{4}/);
  });

  test('the admin sees waiting requests with who sent them, and needs the passcode', async () => {
    await expect(adminApi.adminCall('wrong-code', 'list_verifications')).rejects.toThrow('Wrong passcode.');
    const list = await adminApi.adminCall<
      { id: string; status: string; store_name: string; owner_email: string; photo_paths: string[]; doc_paths: string[]; lat: number }[]
    >(CODE, 'list_verifications');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'pending', store_name: 'Maji Safi Water Depot', owner_email: 'owner1@shop.test' });
    expect(list[0].photo_paths).toHaveLength(2);
    expect(list[0].doc_paths).toHaveLength(1);
    expect(list[0].lat).toBeCloseTo(-1.2921);
  });

  test('approving puts the tick on the business on its own, and a decision cannot be made twice', async () => {
    const [{ id }] = await adminApi.adminCall<{ id: string }[]>(CODE, 'list_verifications');
    await expect(adminApi.adminCall('nope', 'decide_verification', { id, decision: 'approve' })).rejects.toThrow('Wrong passcode.');
    await expect(adminApi.adminCall(CODE, 'decide_verification', { id, decision: 'maybe' })).rejects.toThrow(/not valid/);
    await expect(adminApi.adminCall(CODE, 'decide_verification', { id: 'not-an-id', decision: 'approve' })).rejects.toThrow(/not valid/);
    await expect(
      adminApi.adminCall(CODE, 'decide_verification', { id: '00000000-0000-4000-8000-000000000000', decision: 'approve' }),
    ).rejects.toThrow(/no longer exists/);

    await adminApi.adminCall(CODE, 'decide_verification', { id, decision: 'approve', note: 'Looks genuine' });
    await expect(adminApi.adminCall(CODE, 'decide_verification', { id, decision: 'reject' })).rejects.toThrow(/already decided/);

    act(o1);
    expect(await owner.getVerification(maji.id)).toMatchObject({ verified: true, can_apply: false, request: { status: 'approved' } });
    await expect(send(maji, 'c')).rejects.toThrow(/already verified/);

    act(c1);
    const found = await customer.searchNearby('water', NAIROBI.lat, NAIROBI.lng, 50);
    expect(found.find((s) => s.name === 'Maji Safi Water Depot')).toMatchObject({ verified: true });
    expect(found.find((s) => s.name === 'Westlands Fresh Supermarket')).toMatchObject({ verified: false });
  });

  test('a declined business must wait 30 days from its last request, then may ask again', async () => {
    act(o1);
    const first = await send(westlands, 'w1');
    const [{ id }] = (await adminApi.adminCall<{ id: string; store_id: string }[]>(CODE, 'list_verifications')).filter((r) => r.store_id === westlands.id);
    await adminApi.adminCall(CODE, 'decide_verification', { id, decision: 'reject', note: 'Photos too dark' });

    expect(await owner.getVerification(westlands.id)).toMatchObject({
      verified: false, can_apply: false, request: { status: 'rejected', decision_note: 'Photos too dark' },
    });
    await expect(send(westlands, 'w2')).rejects.toThrow(/You asked recently.*ask again on \d{2} \w{3} \d{4}/);

    await backdate(first.id, 29);
    await expect(send(westlands, 'w3')).rejects.toThrow(/You asked recently/);

    await backdate(first.id, 31);
    expect((await owner.getVerification(westlands.id)).can_apply).toBe(true);
    const again = await send(westlands, 'w4');
    expect(again.id).not.toBe(first.id);
    expect(await sql('select 1 from axon_verifications where store_id = $1', [westlands.id])).toHaveLength(2);
    // a tick was never given to a declined business
    const [row] = await sql<{ verified: boolean }>('select verified from axon_stores where id = $1', [westlands.id]);
    expect(row.verified).toBe(false);
  });

  test('a request nobody answers in 30 days counts as declined, and can no longer be approved', async () => {
    act(o1);
    const sent = await send(karibu, 'k1');
    await backdate(sent.id, 31);

    const state = await owner.getVerification(karibu.id);
    expect(state.request?.status).toBe('expired');
    expect(state.can_apply).toBe(true);

    const waiting = await adminApi.adminCall<{ id: string; store_id: string; status: string }[]>(CODE, 'list_verifications');
    expect(waiting.filter((r) => r.store_id === karibu.id).every((r) => r.status === 'expired')).toBe(true);
    await expect(adminApi.adminCall(CODE, 'decide_verification', { id: sent.id, decision: 'approve' })).rejects.toThrow(/older than 30 days/);
    const [row] = await sql<{ verified: boolean }>('select verified from axon_stores where id = $1', [karibu.id]);
    expect(row.verified).toBe(false);
    expect((await send(karibu, 'k2')).id).not.toBe(sent.id);
  });

  test('the passcode lockout covers the badge door too', async () => {
    as.ip = '10.9.9.9';
    for (let i = 0; i < 5; i++) await expect(adminApi.adminCall('guess', 'list_verifications')).rejects.toThrow('Wrong passcode.');
    await expect(adminApi.adminCall(CODE, 'list_verifications')).rejects.toThrow(/Too many wrong attempts/);
    as.ip = '10.0.0.1';
  });
});

describe('sign in with TriBridge: choosing a side', () => {
  const social = async (email: string, provider = 'custom:tribridge') => {
    const id = await signup('customer', email, 'Social Person');
    await sql("update auth.users set raw_app_meta_data = $2::jsonb where id = $1", [id, JSON.stringify({ provider })]);
    return id;
  };

  test('a brand-new social account may become an owner once; an email account may not', async () => {
    const s1 = await social('social1@x.test');
    act(s1);
    expect(await account.claimRole('owner')).toBe(true);
    expect((await sql<{ role: string }>('select role from axon_profiles where id = $1', [s1]))[0].role).toBe('owner');
    expect(await account.claimRole('owner')).toBe(true);

    act(c1);
    expect(await account.claimRole('owner')).toBe(false);
    expect((await sql<{ role: string }>('select role from axon_profiles where id = $1', [c1]))[0].role).toBe('customer');
  });

  test('it stops working once the account has a business, or is older than 15 minutes', async () => {
    const s2 = await social('social2@x.test', 'custom:tribridge');
    act(s2);
    expect(await account.claimRole('owner')).toBe(true);
    await owner.createStore(s2, shop('Social Shop'));
    expect(await account.claimRole('customer')).toBe(false);

    const s3 = await social('social3@x.test');
    await sql("update axon_profiles set created_at = now() - interval '1 hour' where id = $1", [s3]);
    act(s3);
    expect(await account.claimRole('owner')).toBe(false);

    act(null);
    await expect(account.claimRole('owner')).rejects.toThrow();
  });

  test('a social sign-up without a name still gets a profile name from the provider', async () => {
    const id = await signup('customer', 'named@x.test', '');
    await sql(
      "update auth.users set raw_user_meta_data = $2::jsonb where id = $1",
      [id, JSON.stringify({ name: 'Provider Name' })],
    );
    // the trigger runs on insert, so test the same rule with a fresh insert
    const fresh = await sql<{ id: string }>(
      "insert into auth.users (email, raw_user_meta_data) values ('fresh@x.test', '{\"name\":\"Provider Name\"}') returning id",
    );
    const [p] = await sql<{ full_name: string; role: string }>('select full_name, role from axon_profiles where id = $1', [fresh[0].id]);
    expect(p).toEqual({ full_name: 'Provider Name', role: 'customer' });
  });
});
