// Builds the public download page: the website in ./site plus the finished APK.
// The workflow runs this after the APK is built; the result is what gets published.
//
//   node scripts/make-site.mjs --apk <file.apk> --out <folder> --owner <github user> --repo <site repo>
//                              [--base <https address of the page>] [--apk-url <https address of the file>]
//
// What it does, in plain words:
//   1. copies the page (site/) into the output folder
//   2. puts the APK there as axon.apk, which is the file the Download buttons open
//   3. writes the real version, file size and SHA-256 of that APK into the page, so anyone can
//      check that the file they got is the file that was built
//   4. points the page's address (search results, sharing, sitemap) at where it will be published
//
// Without --base the page lives at https://<owner>.github.io/<repo>/ and the buttons open the file
// beside it. With --base the page is told it lives at that address instead (for example a Render
// site), and with --apk-url the buttons open the file at that address instead of beside the page.
// Use both when the page is on Render but the 40 MB file stays on GitHub, so downloads do not
// use up Render's bandwidth.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The address written into the page in the repository. It is swapped for the real one. */
const DEFAULT_BASE = 'https://ashraf2073.github.io/axon-erp/';

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) {
    if (!a[i].startsWith('--') || a[i + 1] === undefined) throw new Error(`Bad arguments near "${a[i]}"`);
    out[a[i].slice(2)] = a[i + 1];
  }
  for (const k of ['apk', 'out', 'owner', 'repo']) if (!out[k]) throw new Error(`Missing --${k}`);
  return out;
}

/** Swaps text that must be there, and stops the build if it is not (never publish a half-filled page). */
function swap(text, from, to, what) {
  if (!text.includes(from)) throw new Error(`The page has no ${what} to fill in (looked for: ${from})`);
  return text.split(from).join(to);
}

/** A web address that must be https. Anything else stops the build instead of reaching a published page. */
function httpsAddress(value, what) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${what} is not a web address: ${value}`);
  }
  if (url.protocol !== 'https:') throw new Error(`${what} must start with https:// (got: ${value})`);
  url.hash = '';
  return url;
}

export function makeSite({ apk, out, owner, repo, base: pageAddress, apkUrl: fileAddress, notes = '', today = new Date() }) {
  if (!existsSync(apk)) throw new Error(`APK not found: ${apk}`);
  const site = path.join(root, 'site');
  if (!existsSync(path.join(site, 'index.html'))) throw new Error('The site folder is missing');

  const expo = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
  const version = expo?.version;
  if (!version) throw new Error('app.json has no version');
  const versionCode = Number(expo?.android?.versionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error('app.json has no android versionCode');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(site, out, { recursive: true });
  cpSync(apk, path.join(out, 'axon.apk'));
  writeFileSync(path.join(out, '.nojekyll'), '');

  const bytes = readFileSync(apk);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const mb = `${(statSync(apk).size / (1024 * 1024)).toFixed(1)} MB`;
  let base = `https://${owner.toLowerCase()}.github.io/${repo}/`;
  if (pageAddress) {
    const u = httpsAddress(pageAddress, '--base');
    u.search = '';
    if (!u.pathname.endsWith('/')) u.pathname += '/';
    base = u.toString();
  }
  let apkUrl = 'axon.apk'; // the file sits beside the page
  if (fileAddress) {
    const u = httpsAddress(fileAddress, '--apk-url');
    if (!u.pathname.endsWith('.apk')) throw new Error(`--apk-url must end in .apk (got: ${fileAddress})`);
    apkUrl = u.toString();
  }
  const day = today.toISOString().slice(0, 10);

  let html = readFileSync(path.join(out, 'index.html'), 'utf8');
  // the file's own address is filled in first, so the page-address swap below cannot rewrite it
  html = swap(html, `${DEFAULT_BASE}axon.apk`, fileAddress ? apkUrl : `${base}axon.apk`, 'search download address');
  html = swap(html, DEFAULT_BASE, base, 'page address');
  html = swap(html, 'apkUrl: "axon.apk"', `apkUrl: "${apkUrl}"`, 'download address');
  html = swap(html, 'href="axon.apk"', `href="${apkUrl}"`, 'download buttons');
  html = swap(html, 'version: "1.0.0"', `version: "${version}"`, 'version');
  html = swap(html, '"softwareVersion":"1.0.0"', `"softwareVersion":"${version}"`, 'search version');
  html = swap(html, 'size: ""', `size: "${mb}"`, 'file size');
  html = swap(html, 'sha256: ""', `sha256: "${sha}"`, 'checksum');
  writeFileSync(path.join(out, 'index.html'), html);

  for (const f of ['sitemap.xml', 'robots.txt']) {
    let t = readFileSync(path.join(out, f), 'utf8');
    t = t.split(DEFAULT_BASE).join(base);
    t = t.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${day}</lastmod>`);
    writeFileSync(path.join(out, f), t);
  }
  // The app reads this small file to tell people a newer version is ready. The address inside it is
  // always a full one, because the app opens it from outside the page.
  const latest = {
    versionCode,
    version,
    apkUrl: new URL(apkUrl, base).toString(),
    size: statSync(apk).size,
    sha256: sha,
    notes: String(notes || '').slice(0, 400),
    publishedAt: today.toISOString(),
  };
  writeFileSync(path.join(out, 'latest.json'), JSON.stringify(latest, null, 2) + '\n');
  return { base, apkUrl, version, versionCode, sha, mb };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const a = args();
    const r = makeSite({ ...a, apkUrl: a['apk-url'], notes: a.notes });
    console.log(`Page ready for ${r.base}`);
    console.log(`Download buttons open ${r.apkUrl}`);
    console.log(`APK ${r.mb}, version ${r.version} (build ${r.versionCode}), SHA-256 ${r.sha}`);
  } catch (e) {
    console.error(`Could not prepare the download page: ${e.message}`);
    process.exit(1);
  }
}
