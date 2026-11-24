import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScreenPrompt } from '../client/src/ui/prompt.ts';

test('permiso en caja: pregunta, opciones y cursor', () => {
  const screen = [
    '> arregla el build',
    '',
    '╭──────────────────────────────────────────────╮',
    '│ Bash command                                 │',
    '│                                              │',
    '│   mvn clean install                          │',
    '│   Compila el proyecto                        │',
    '│                                              │',
    '│ Do you want to proceed?                      │',
    '│ ❯ 1. Yes                                     │',
    "│   2. Yes, and don't ask again for mvn        │",
    '│   3. No, and tell Claude what to do (esc)    │',
    '╰──────────────────────────────────────────────╯',
  ];
  const p = parseScreenPrompt(screen);
  assert.ok(p);
  assert.equal(p.question, 'Bash command\n\n  mvn clean install\n  Compila el proyecto\n\nDo you want to proceed?');
  assert.deepEqual(p.options.map((o) => [o.n, o.label, o.selected]), [
    [1, 'Yes', true],
    [2, "Yes, and don't ask again for mvn", false],
    [3, 'No, and tell Claude what to do (esc)', false],
  ]);
});

test('pregunta con opciones explicadas y pie de ayuda', () => {
  const screen = [
    '────────────────────────────────',
    '☐ Base de datos',
    '',
    '¿Qué motor uso?',
    '',
    '❯ 1. PostgreSQL',
    '     Relacional, el de siempre',
    '  2. SQLite',
    '     Un archivo, sin servidor',
    '  3. Type something.',
    '',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
  ];
  const p = parseScreenPrompt(screen);
  assert.ok(p);
  assert.equal(p.question, '☐ Base de datos\n\n¿Qué motor uso?');
  assert.equal(p.options.length, 3);
  assert.equal(p.options[0].detail, 'Relacional, el de siempre');
  assert.equal(p.options[1].detail, 'Un archivo, sin servidor');
  assert.equal(p.options[2].detail, undefined);
});

test('toma la última lista de la pantalla, no una anterior', () => {
  const screen = ['1. viejo', '2. viejo', '────────', 'Otra pregunta', '1. Sí', '2. No'];
  const p = parseScreenPrompt(screen);
  assert.ok(p);
  assert.deepEqual(p.options.map((o) => o.label), ['Sí', 'No']);
  assert.equal(p.question, 'Otra pregunta');
  assert.equal(p.options[0].selected, true);
});

test('sin lista numerada (o con una sola opción) no hay decisión', () => {
  assert.equal(parseScreenPrompt(['hola', '> escribe aquí']), undefined);
  assert.equal(parseScreenPrompt(['1. solo una']), undefined);
  assert.equal(parseScreenPrompt(['2. empieza en dos', '3. tres']), undefined);
});
