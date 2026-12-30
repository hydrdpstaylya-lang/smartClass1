import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('exam recording migrations create a private bucket with the same 40 MiB limit', () => {
  const dedicated = read('../database/exam-recordings.sql');
  const fullSetup = read('../database/setup.sql');

  for (const sql of [dedicated, fullSetup]) {
    assert.match(sql, /values\s*\(\s*'exam-recordings'\s*,\s*'exam-recordings'\s*,\s*false\s*,\s*41943040\s*,/i);
    assert.match(sql, /file_size_limit\s*=\s*excluded\.file_size_limit/i);
    assert.match(sql, /public\s*=\s*false/i);
  }

  assert.doesNotMatch(dedicated, /104857600/);
  assert.doesNotMatch(fullSetup, /104857600/);
});
