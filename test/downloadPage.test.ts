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
  // the three Download buttons carry the real link in the page itself, so they work without JavaScript
  expect(html.match(/href="axon\.apk"/g)).toHaveLength(3);
  expect(html).toContain('https://some-owner.github.io/my-axon/');
  expect(html).not.toContain('ashraf2073.github.io/axon-erp');
  expect(readFileSync(path.join(out, 'sitemap.xml'), 'utf8')).toContain('https://some-owner.github.io/my-axon/');
  expect(readFileSync(path.join(out, 'robots.txt'), 'utf8')).toContain('https://some-owner.github.io/my-axon/sitemap.xml');
  for (const f of ['axon.apk', 'icon.png', 'og.png', '.nojekyll']) expect(existsSync(path.join(out, f))).toBe(true);
  expect(createHash('sha256').update(readFileSync(path.join(out, 'axon.apk'))).digest('hex')).toBe(sha);
});

test('the page is set in Patrick Hand from its own files, with nothing fetched from other sites', () => {
  const { out } = build();
  const html = readFileSync(path.join(out, 'index.html'), 'utf8');
  expect(html).toContain('@font-face{font-family:"Patrick Hand"');
  expect(html).toContain('fonts/PatrickHand-Latin.woff2');
  // Patrick Hand has one weight, so the page never asks for a bold and never fakes one
  expect(html).toContain('font-synthesis:none');
  expect(html).not.toMatch(/font(-weight)?:\s*(500|600|700|800)/);
  expect(html).not.toMatch(/Syne|DM Sans|googleapis|gstatic/);
  // the font file is a real WOFF2, small enough for a quick first load, and carries its license
  const font = readFileSync(path.join(out, 'fonts/PatrickHand-Latin.woff2'));
  expect(font.subarray(0, 4).toString('latin1')).toBe('wOF2');
  expect(font.length).toBeLessThan(60_000);
  expect(readFileSync(path.join(out, 'fonts/LICENSE.txt'), 'utf8')).toContain('SIL Open Font License');
});

test('the page can live on one address while the APK file stays on another', () => {
  const work = tmp();
  const { apk, sha } = makeApk(work);
  const out = path.join(work, 'site');
  const page = 'https://axon-erp-5va3.onrender.com';
  const file = 'https://ashraf2073.github.io/site-repo/axon.apk';
  const log = execFileSync(
    'node',
    [
      path.join(root, 'scripts/make-site.mjs'), '--apk', apk, '--out', out,
      '--owner', 'ashraf2073', '--repo', 'site-repo', '--base', page, '--apk-url', file,
    ],
    { encoding: 'utf8' },
  );
  expect(log).toContain(`Page ready for ${page}/`);
  const html = readFileSync(path.join(out, 'index.html'), 'utf8');
  // search results and sharing use the page's own address
  expect(html).toContain(`<link rel="canonical" href="${page}/">`);
  expect(html).toContain(`<meta property="og:url" content="${page}/">`);
  expect(html).toContain(`<meta property="og:image" content="${page}/og.png">`);
  expect(html).toContain(`"url":"${page}/"`);
  // every way to download opens the file where it really is, with or without JavaScript
  expect(html).toContain(`"downloadUrl":"${file}"`);
  expect(html).toContain(`apkUrl: "${file}"`);
  expect(html.match(new RegExp(`href="${file}"`, 'g'))).toHaveLength(3);
  expect(html).not.toContain('href="axon.apk"');
  expect(html).not.toContain('ashraf2073.github.io/axon-erp');
  expect(readFileSync(path.join(out, 'sitemap.xml'), 'utf8')).toContain(`${page}/`);
  expect(readFileSync(path.join(out, 'robots.txt'), 'utf8')).toContain(`${page}/sitemap.xml`);
  // the file is still put beside the page, for whichever host serves it
  expect(createHash('sha256').update(readFileSync(path.join(out, 'axon.apk'))).digest('hex')).toBe(sha);
});

test('an address that is not https, or a file address that is not an APK, stops the build', () => {
  const run = (...extra: string[]) => {
    const work = tmp();
    const { apk } = makeApk(work);
    return execFileSync(
      'node',
      [path.join(root, 'scripts/make-site.mjs'), '--apk', apk, '--out', path.join(work, 'site'), '--owner', 'a', '--repo', 'b', ...extra],
      { stdio: 'pipe' },
    );
  };
  expect(() => run('--base', 'http://axon-erp.example.com')).toThrow();
  expect(() => run('--base', 'not a web address')).toThrow();
  expect(() => run('--apk-url', 'https://example.com/axon.zip')).toThrow();
  expect(() => run('--apk-url', 'http://example.com/axon.apk')).toThrow();
  expect(() => run('--base', 'https://axon-erp-5va3.onrender.com', '--apk-url', 'https://example.com/axon.apk')).not.toThrow();
});

test('the share picture is the size the page says it is', () => {
  const { out } = build();
  const html = readFileSync(path.join(out, 'index.html'), 'utf8');
  const png = readFileSync(path.join(out, 'og.png'));
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  expect(html).toContain(`<meta property="og:image:width" content="${w}">`);
  expect(html).toContain(`<meta property="og:image:height" content="${h}">`);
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

test('the page folder carries latest.json so the app can tell people an update is ready', () => {
  const { out, sha } = build('Some-Owner', 'my-axon');
  const latest = JSON.parse(readFileSync(path.join(out, 'latest.json'), 'utf8'));
  const expo = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
  expect(latest.versionCode).toBe(expo.android.versionCode);
  expect(latest.version).toBe(expo.version);
  // the app opens this from outside the page, so the link is a full one
  expect(latest.apkUrl).toBe('https://some-owner.github.io/my-axon/axon.apk');
  expect(latest.sha256).toBe(sha);
  expect(latest.size).toBe(300_000);
  expect(Number.isNaN(Date.parse(latest.publishedAt))).toBe(false);
});

test('latest.json points at the APK file address when the APK lives on another site', () => {
  const work = tmp();
  const { apk } = makeApk(work);
  const out = path.join(work, 'site');
  execFileSync(
    'node',
    [
      path.join(root, 'scripts/make-site.mjs'), '--apk', apk, '--out', out, '--owner', 'o', '--repo', 'r',
      '--apk-url', 'https://ashraf2073.github.io/site-repo/axon.apk', '--notes', 'Dark mode and a new menu',
    ],
    { encoding: 'utf8' },
  );
  const latest = JSON.parse(readFileSync(path.join(out, 'latest.json'), 'utf8'));
  expect(latest.apkUrl).toBe('https://ashraf2073.github.io/site-repo/axon.apk');
  expect(latest.notes).toBe('Dark mode and a new menu');
});
