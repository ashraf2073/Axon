import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

test('the whole file runs twice, then the newest parts run again, and a tick given in between survives', () => {
  const run = spawnSync(process.execPath, [path.join(__dirname, 'rerun.mjs')], { encoding: 'utf8', timeout: 90000 });
  expect(`${run.stdout}${run.stderr}`).toContain('RERUN_OK');
  expect(run.status).toBe(0);
}, 100000);
