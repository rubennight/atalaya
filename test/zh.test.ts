import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T, both, removeEs, removeZh, zhMode } from '../client/src/ui/zh.ts';

test('removeZh: quita el chino tras un separador, junto a una palabra o en una segunda línea', () => {
  assert.equal(removeZh('ESCRÍBELE A ECHO · 向 ECHO 发送消息'), 'ESCRÍBELE A ECHO');
  assert.equal(removeZh('2 agentes · 2 个智能体'), '2 agentes');
  assert.equal(removeZh('Usuario · todos tus proyectos · 用户级，所有项目'), 'Usuario · todos tus proyectos');
  assert.equal(removeZh('120 caracteres · 120 个字符'), '120 caracteres');
  assert.equal(removeZh('SIN NOMBRE 未命名'), 'SIN NOMBRE');
  assert.equal(removeZh('TEMA 主题 ·'), 'TEMA ·');
  assert.equal(removeZh('RUTA 路径 ›'), 'RUTA ›');
  assert.equal(removeZh('Sin descripción. / 无描述。'), 'Sin descripción.');
  assert.equal(removeZh('Hola\n你好'), 'Hola');
  assert.equal(removeZh('solo español'), 'solo español');
});

test('T y both respetan el interruptor', () => {
  try {
    zhMode.on = true;
    assert.equal(both('a', '甲'), 'a\n甲');
    assert.equal(T('a · 甲'), 'a · 甲');
    zhMode.on = false;
    assert.equal(both('a', '甲'), 'a');
    assert.equal(T('a · 甲'), 'a');
  } finally {
    zhMode.on = true;
  }
});

test('removeEs: deja el chino y conserva lo que no tiene traducción', () => {
  assert.equal(removeEs('ESCRÍBELE A ECHO · 向 ECHO 发送消息'), '向 ECHO 发送消息');
  assert.equal(removeEs('2 agentes · 2 个智能体'), '2 个智能体');
  assert.equal(removeEs('Usuario · todos tus proyectos · 用户级，所有项目'), '用户级，所有项目');
  assert.equal(removeEs('SIN NOMBRE 未命名'), '未命名');
  assert.equal(removeEs('TEMA 主题 ·'), '主题 ·');
  assert.equal(removeEs('RUTA 路径 ›'), '路径 ›');
  assert.equal(removeEs('Sin descripción. / 无描述。'), '无描述。');
  assert.equal(removeEs('Hola\n你好'), '你好');
  assert.equal(removeEs('solo español'), 'solo español');
});

test('T y both con el español apagado', () => {
  try {
    zhMode.es = false;
    assert.equal(both('a', '甲'), '甲');
    assert.equal(T('a · 甲'), '甲');
    assert.equal(T('sin traducción'), 'sin traducción');
  } finally {
    zhMode.es = true;
  }
});
