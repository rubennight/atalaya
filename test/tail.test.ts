import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Tail } from '../server/claude/tail.ts';

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'cd98-'));
  return { dir, file: join(dir, 'a.jsonl'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('devuelve solo líneas completas y guarda la parcial', () => {
  const t = tmp();
  try {
    writeFileSync(t.file, 'uno\ndos\ntr');
    const tail = new Tail(t.file);
    let r = tail.read();
    assert.deepEqual(r.lines.map((l) => [l.text, l.at]), [['uno', 0], ['dos', 4]]);
    appendFileSync(t.file, 'es\ncuatro\n');
    r = tail.read();
    assert.deepEqual(r.lines.map((l) => l.text), ['tres', 'cuatro']);
    assert.equal(tail.read().lines.length, 0);
  } finally {
    t.done();
  }
});

test('multibyte partido entre lecturas', () => {
  const t = tmp();
  try {
    const bytes = Buffer.from('ñandú\n');
    writeFileSync(t.file, bytes.subarray(0, 1));
    const tail = new Tail(t.file);
    assert.equal(tail.read().lines.length, 0);
    appendFileSync(t.file, bytes.subarray(1));
    assert.deepEqual(tail.read().lines.map((l) => l.text), ['ñandú']);
  } finally {
    t.done();
  }
});

test('prime descarta la primera línea cortada', () => {
  const t = tmp();
  try {
    writeFileSync(t.file, 'aaaaaaaaaa\nbbb\nccc\n');
    const tail = new Tail(t.file);
    tail.prime(10);
    assert.deepEqual(tail.read().lines.map((l) => l.text), ['bbb', 'ccc']);
  } finally {
    t.done();
  }
});

test('detecta truncado y archivo ausente', () => {
  const t = tmp();
  try {
    writeFileSync(t.file, 'larga línea uno\nlarga línea dos\n');
    const tail = new Tail(t.file);
    tail.read();
    writeFileSync(t.file, 'x\n');
    const r = tail.read();
    assert.equal(r.reset, true);
    assert.deepEqual(r.lines.map((l) => l.text), ['x']);
    assert.equal(new Tail(join(t.dir, 'no-existe')).read().missing, true);
  } finally {
    t.done();
  }
});
