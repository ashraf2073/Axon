// Makes the web shop ready to publish: copies it into web-shop/dist and writes config.js from the two
// values SUPABASE_URL and SUPABASE_ANON_KEY (the same ones the APK is built with).
//
//   Render static site:  Root Directory web-shop · Build Command node build.mjs · Publish Directory dist
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.WEB_SHOP_OUT || join(here, 'dist');

function fail(message) {
  console.error(`Web shop not built: ${message}`);
  process.exit(1);
}

const address = (process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim();
if (!address || !key) fail('set SUPABASE_URL and SUPABASE_ANON_KEY in the Environment settings of the site.');

let origin = '';
try {
  const url = new URL(address);
  if (url.protocol !== 'https:') fail('SUPABASE_URL must start with https://');
  origin = url.origin;
} catch {
  fail('SUPABASE_URL is not a web address.');
}

// everything published here can be read by anyone, so a secret key must never get in
let role = '';
try {
  role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role;
} catch {
  role = '';
}
if (key.startsWith('sb_secret_') || (role && role !== 'anon')) {
  fail('SUPABASE_ANON_KEY holds a secret (service role) key. Use the "anon public" key.');
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of ['shop.css', 'shop.js', 'lib.js', 'icon.svg', 'vendor/supabase.js', 'vendor/qrcode.js', 'vendor/LICENSES.txt']) {
  copyFileSync(join(here, file), join(out, file.replace('vendor/', '')));
}
writeFileSync(join(out, 'index.html'), readFileSync(join(here, 'index.html'), 'utf8').replace('__SUPABASE_ORIGIN__', origin));
writeFileSync(join(out, 'config.js'), `window.AXON_SHOP=${JSON.stringify({ url: origin, key })};\n`);
console.log(`Web shop built in ${out}`);
