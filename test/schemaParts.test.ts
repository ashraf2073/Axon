import { readdirSync, readFileSync } from 'fs';
import path from 'path';

/**
 * supabase/parts holds schema.sql cut into small pieces for pasting on a phone. They must always
 * add up to exactly the same file, so a change to schema.sql needs `node scripts/split-schema.mjs`.
 */
const root = path.join(__dirname, '..', 'supabase');
const files = readdirSync(path.join(root, 'parts'))
  .filter((f) => f.endsWith('.sql'))
  .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));

test('the parts add up to schema.sql, and each is small enough to paste', () => {
  const whole = readFileSync(path.join(root, 'schema.sql'), 'utf8');
  const parts = files.map((f) => readFileSync(path.join(root, 'parts', f), 'utf8'));
  parts.forEach((p) => expect(p.length).toBeLessThan(15000));
  expect(files.length).toBeGreaterThan(1);
  // every part starts with the same three header lines (two comments and a blank line)
  const body = parts.map((p) => p.split('\n').slice(3).join('\n')).join('');
  expect(body).toBe(whole);
  files.forEach((f, i) => expect(f).toBe(`part-${i + 1}-of-${files.length}.sql`));
});
