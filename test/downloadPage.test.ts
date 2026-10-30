import { execFileSync } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

/**
 * The build turns the finished APK into a public download page and publishes it. These tests run
 * the same two scripts the workflow runs, with a made-up APK and a local folder standing in for
 * the public GitHub repository.
 */
const root = path.join(__dirname, '..');
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'axon-site-'));
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

function makeApk(dir: string) {
  const apk = path.join(dir, 'app-release.apk');
  const bytes = randomBytes(300_000);
  writeFileSync(apk, bytes);
  return { apk, sha: createHash('sha256').update(bytes).digest('hex') };
}

function build(owner = 'ashraf2073', repo = 'axon-erp') {
  const work = tmp();
  const { apk, sha } = makeApk(work);
  const out = path.join(work, 'site');
  execFileSync(
    'node',
    [path.join(root, 'scripts/make-site.mjs'), '--apk', apk, '--out', out, '--owner', owner, '--repo', repo],
    { encoding: 'utf8' },
  );
  return { out, sha, work };
}

test('the page gets the real checksum, size, version and address', () => {
  const { out, sha } = build('Some-Owner', 'my-axon');
  const html = readFileSync(path.join(out, 'index.html'), 'utf8');
  const version = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo.version;
  expect(html).toContain(`sha256: "${sha}"`);
  expect(html).toContain('size: "0.3 MB"');
  expect(html).toContain(`version: "${version}"`);
  expect(html).toContain('apkUrl: "axon.apk"');
  expect(html).toContain('https://some-owner.github.io/my-axon/');
  expect(html).not.toContain('ashraf2073.github.io/axon-erp');
  expect(readFileSync(path.join(out, 'sitemap.xml'), 'utf8')).toContain('https://some-owner.github.io/my-axon/');
  expect(readFileSync(path.join(out, 'robots.txt'), 'utf8')).toContain('https://some-owner.github.io/my-axon/sitemap.xml');
  for (const f of ['axon.apk', 'icon.png', 'og.png', '.nojekyll']) expect(existsSync(path.join(out, f))).toBe(true);
  expect(createHash('sha256').update(readFileSync(path.join(out, 'axon.apk'))).digest('hex')).toBe(sha);
});

test('a missing APK stops the build instead of publishing a page with no file', () => {
  const out = path.join(tmp(), 'site');
  expect(() =>
    execFileSync(
      'node',
      [path.join(root, 'scripts/make-site.mjs'), '--apk', '/nope/app.apk', '--out', out, '--owner', 'a', '--repo', 'b'],
      { stdio: 'pipe' },
    ),
  ).toThrow();
});

test('publishing replaces the previous page with one fresh commit', () => {
  const { out, sha } = build();
  const remote = path.join(tmp(), 'public.git');
  mkdirSync(remote);
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  const run = () => execFileSync('bash', [path.join(root, 'scripts/publish-site.sh'), out, remote], { encoding: 'utf8' });

  run();
  run(); // a second publish must not pile up history
  expect(git(remote, 'rev-list', '--count', 'main')).toBe('1');
  const files = git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  expect(files).toEqual(expect.arrayContaining(['index.html', 'axon.apk', 'sitemap.xml', 'robots.txt', '.nojekyll']));
  expect(git(remote, 'show', 'main:index.html')).toContain(sha);
});
