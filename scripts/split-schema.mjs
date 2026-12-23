// Cuts supabase/schema.sql into small parts in supabase/parts/, for pasting into the Supabase
// SQL Editor on a phone (the editor accepts at most 20,000 characters per paste).
// Every part ends at a complete statement, so the parts can be run one after another.
//
//   node scripts/split-schema.mjs
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 10000;
const HARD = 18000;

const sql = readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8');

/** Splits into statements, never inside quotes, comments or $$ blocks. Leading comments stay with the statement after them. */
function units(text) {
  const out = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === '--') {
      const nl = text.indexOf('\n', i);
      i = nl === -1 ? text.length : nl + 1;
    } else if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (c === "'" || c === '"') {
      i += 1;
      while (i < text.length) {
        if (text[i] === c) {
          if (text[i + 1] === c) i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
    } else if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
      if (m) {
        const end = text.indexOf(m[0], i + m[0].length);
        i = end === -1 ? text.length : end + m[0].length;
      } else i += 1;
    } else if (c === ';') {
      i += 1;
      if (text[i] === '\n') i += 1;
      out.push(text.slice(start, i));
      start = i;
    } else i += 1;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

const startsSection = (u) => /^\s*-- -{20,}\n-- [^\n]+\n-- -{20,}/.test(u);

const chunks = [];
let cur = '';
for (const u of units(sql)) {
  const tooBig = cur && cur.length + u.length > LIMIT;
  const sectionBreak = cur && startsSection(u) && cur.length >= LIMIT * 0.6;
  if (tooBig || sectionBreak) {
    chunks.push(cur);
    cur = '';
  }
  cur += u;
}
if (cur.trim()) chunks.push(cur);

const dir = path.join(root, 'supabase/parts');
mkdirSync(dir, { recursive: true });
for (const f of readdirSync(dir)) if (f.endsWith('.sql')) rmSync(path.join(dir, f));

chunks.forEach((body, k) => {
  if (body.length > HARD) throw new Error(`part ${k + 1} is ${body.length} characters, over ${HARD}`);
  const n = chunks.length;
  const second =
    k === n - 1
      ? '-- When this last part says Success, the database is ready.'
      : '-- When this part says Success, open the next one. Do not skip any.';
  writeFileSync(
    path.join(dir, `part-${k + 1}-of-${n}.sql`),
    `-- AXON database setup, part ${k + 1} of ${n}. Run the parts in order, one at a time.\n${second}\n\n${body}`,
  );
});

// Someone who already ran the parts of the previous version only needs what was added since.
// The marker line is the first line of the newest "Version" block at the end of schema.sql.
const UPGRADE_MARKER = '-- Version 3:';
const at = sql.indexOf(UPGRADE_MARKER);
if (at < 0) throw new Error(`schema.sql has no "${UPGRADE_MARKER}" block`);
const tail = sql.slice(sql.lastIndexOf('-- ====', at));
const up = [];
let upCur = '';
for (const u of units(tail)) {
  if (upCur && upCur.length + u.length > LIMIT) {
    up.push(upCur);
    upCur = '';
  }
  upCur += u;
}
if (upCur.trim()) up.push(upCur);
const upDir = path.join(root, 'supabase/upgrade');
mkdirSync(upDir, { recursive: true });
for (const f of readdirSync(upDir)) if (f.endsWith('.sql')) rmSync(path.join(upDir, f));
up.forEach((body, k) => {
  if (body.length > HARD) throw new Error(`upgrade part ${k + 1} is ${body.length} characters, over ${HARD}`);
  const second =
    k === up.length - 1
      ? '-- When this last part says Success, the update is done.'
      : '-- When this part says Success, open the next one. Do not skip any.';
  writeFileSync(
    path.join(upDir, `v3-part-${k + 1}-of-${up.length}.sql`),
    `-- AXON database update (version 3), part ${k + 1} of ${up.length}. Only for a database that already has the earlier parts.\n${second}\n\n${body}`,
  );
});
console.log(`wrote ${up.length} upgrade parts:`, up.map((c) => c.length).join(', '), 'characters');
console.log(`wrote ${chunks.length} parts:`, chunks.map((c) => c.length).join(', '), 'characters');
