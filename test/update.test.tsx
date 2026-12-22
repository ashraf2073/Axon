import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';
import { fetchLatest, isNewer, parseLatest } from '../src/lib/update';
import { SNOOZE_MS, useUpdate } from '../src/state/update';
import { UpdateNotice } from '../src/ui/UpdateNotice';
import { act, screen } from './harness';

const good = { versionCode: 120, version: '1.2.0', apkUrl: 'https://example.github.io/axon-erp/axon.apk', notes: 'Dark mode' };
const answer = (body: unknown, ok = true) => async () => ({ ok, json: async () => body });

beforeEach(async () => {
  await AsyncStorage.clear();
  useUpdate.setState({ available: null, lastChecked: 0 });
});

test('latest.json is only trusted when it is complete and the link is a safe https .apk address', () => {
  expect(parseLatest(good)).toEqual(good);
  expect(parseLatest({ ...good, versionCode: '120' })?.versionCode).toBe(120);
  for (const bad of [
    null,
    'text',
    {},
    { ...good, versionCode: 0 },
    { ...good, versionCode: 1.5 },
    { ...good, apkUrl: 'http://example.com/axon.apk' },
    { ...good, apkUrl: 'https://example.com/page.html' },
    { ...good, apkUrl: 'javascript:alert(1)' },
    { ...good, apkUrl: 5 },
  ]) {
    expect(parseLatest(bad)).toBeNull();
  }
});

test('an update is offered only when the published build is higher than the installed one', () => {
  const latest = parseLatest(good)!;
  expect(isNewer(latest, 119)).toBe(true);
  expect(isNewer(latest, 120)).toBe(false);
  expect(isNewer(latest, 121)).toBe(false);
  // an unknown installed build never triggers a notice
  expect(isNewer(latest, 0)).toBe(false);
  expect(isNewer(latest, Number.NaN)).toBe(false);
});

test('the first address that answers well is used, and a dead one is skipped', async () => {
  const calls: string[] = [];
  const fetchFn = async (url: string) => {
    calls.push(url);
    if (url.startsWith('https://down.example')) throw new Error('offline');
    return { ok: true, json: async () => good };
  };
  const got = await fetchLatest(['https://down.example/latest.json', 'https://up.example/latest.json'], fetchFn);
  expect(got).toEqual(good);
  expect(calls).toHaveLength(2);
  expect(await fetchLatest(['https://x.example/latest.json'], answer({}, false))).toBeNull();
  expect(await fetchLatest(['https://x.example/latest.json'], answer({ nonsense: true }))).toBeNull();
});

test('the notice shows for a newer build, Later puts it off for the same build, and Update now opens the file', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue();
  await render(<UpdateNotice />);
  expect(screen.queryByText('A new AXON is ready')).toBeNull();

  const fetchFn = answer(good);
  await act(async () => {
    await useUpdate.getState().check({ installed: 100, urls: ['https://u.example/latest.json'], fetchFn });
  });
  expect(await screen.findByText('A new AXON is ready')).toBeTruthy();
  expect(screen.getByText(/Version 1.2.0 is out/)).toBeTruthy();
  expect(screen.getByText('Dark mode')).toBeTruthy();

  await fireEvent.press(screen.getByText('Later'));
  expect(screen.queryByText('A new AXON is ready')).toBeNull();
  const saved = JSON.parse((await AsyncStorage.getItem('axon.update.snooze.v1'))!);
  expect(saved.code).toBe(120);
  expect(saved.until).toBeGreaterThan(Date.now() + SNOOZE_MS - 60_000);

  // the same build is not offered again straight away ...
  await act(async () => {
    await useUpdate.getState().check({ installed: 100, urls: ['https://u.example/latest.json'], fetchFn, force: false });
  });
  expect(useUpdate.getState().available).toBeNull();
  // ... but a still newer one is
  await act(async () => {
    useUpdate.setState({ lastChecked: 0 });
    await useUpdate.getState().check({ installed: 100, urls: ['https://u.example/latest.json'], fetchFn: answer({ ...good, versionCode: 130, version: '1.3.0' }) });
  });
  expect(await screen.findByText(/Version 1.3.0 is out/)).toBeTruthy();

  await fireEvent.press(screen.getByText('Update now'));
  expect(open).toHaveBeenCalledWith(good.apkUrl);
});

test('no notice when the phone already has the newest build, or when nothing can be reached', async () => {
  await act(async () => {
    expect(await useUpdate.getState().check({ installed: 120, urls: ['https://u.example/latest.json'], fetchFn: answer(good) })).toBeNull();
  });
  await act(async () => {
    useUpdate.setState({ lastChecked: 0 });
    expect(await useUpdate.getState().check({ installed: 100, urls: ['https://u.example/latest.json'], fetchFn: async () => { throw new Error('no signal'); } })).toBeNull();
  });
  expect(useUpdate.getState().available).toBeNull();
});
