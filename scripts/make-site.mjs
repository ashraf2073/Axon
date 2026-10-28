// Builds the public download page: the website in ./site plus the finished APK.
// The workflow runs this after the APK is built; the result is what gets published.
//
//   node scripts/make-site.mjs --apk <file.apk> --out <folder> --owner <github user> --repo <site repo>
//
// What it does, in plain words:
//   1. copies the page (site/) into the output folder
//   2. puts the APK there as axon.apk, which is the file the Download buttons open
//   3. writes the real version, file size and SHA-256 of that APK into the page, so anyone can
//      check that the file they got is the file that was built
//   4. points the page's address (search results, sharing, sitemap) at where it will be published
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

export function makeSite({ apk, out, owner, repo, today = new Date() }) {
  if (!existsSync(apk)) throw new Error(`APK not found: ${apk}`);
  const site = path.join(root, 'site');
  if (!existsSync(path.join(site, 'index.html'))) throw new Error('The site folder is missing');

  const version = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo?.version;
  if (!version) throw new Error('app.json has no version');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(site, out, { recursive: true });
  cpSync(apk, path.join(out, 'axon.apk'));
  writeFileSync(path.join(out, '.nojekyll'), '');

  const bytes = readFileSync(apk);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const mb = `${(statSync(apk).size / (1024 * 1024)).toFixed(1)} MB`;
  const base = `https://${owner.toLowerCase()}.github.io/${repo}/`;
  const day = today.toISOString().slice(0, 10);

  let html = readFileSync(path.join(out, 'index.html'), 'utf8');
  html = swap(html, DEFAULT_BASE, base, 'page address');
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
  return { base, version, sha, mb };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = makeSite(args());
    console.log(`Page ready for ${r.base}`);
    console.log(`APK ${r.mb}, version ${r.version}, SHA-256 ${r.sha}`);
  } catch (e) {
    console.error(`Could not prepare the download page: ${e.message}`);
    process.exit(1);
  }
}
