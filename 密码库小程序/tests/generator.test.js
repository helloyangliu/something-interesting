const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { randomBytes } = require('node:crypto');

// 禁用 Node 的 Web Crypto，让预取、生成及补种都走模拟的微信接口。
function setup(t) {
  const requests = [], messages = [], updates = [];
  const app = {
    ensureUnlocked: () => true,
    loadGeneratorHistory: () => [],
    updatePassword(id, patch) { updates.push({ id, length: patch.password.length }); return true; }
  };
  let component, page;
  const globals = {
    crypto: undefined,
    wx: {
      getRandomValues(options) { requests.push(options); },
      showToast({ title }) { messages.push(title); },
      showModal(options) { options.success({ confirm: true }); },
      showShareMenu() {}
    },
    getApp: () => app,
    Component(definition) { component = definition; },
    Page(definition) { page = definition; }
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(global, name, old);
      else delete global[name];
    });
  }
  for (const path of ['../utils/random', '../utils/password', '../utils/crypto-js',
    '../pages/password-generator/password-generator', '../pages/password-detail/password-detail']) {
    delete require.cache[require.resolve(path)];
  }
  require('../pages/password-generator/password-generator');
  require('../pages/password-detail/password-detail');
  const Random = require('../utils/random');
  const setData = function (patch) { Object.assign(this.data, patch); };
  const generator = {
    ...component.methods, ...component.lifetimes, data: { ...component.data }, setData
  };
  const detail = { ...page, data: { ...page.data, id: 'test' }, setData, loadEntry() {} };
  function succeed(request = requests.at(-1)) {
    request.success({ randomValues: randomBytes(request.length).buffer });
  }
  return { generator, detail, requests, messages, updates, Random, succeed, app };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('首次打开等待微信回调，自动生成标准密码，换一个仍能生成', async t => {
  const { generator, requests, messages, succeed } = setup(t);
  generator.attached();
  assert.equal(generator.data.generating, true);
  assert.equal(generator.data.generatedPassword, '');
  assert.equal(requests.length, 1);
  succeed();
  await flush();
  assert.equal(generator.data.generatedPassword.length, 16);
  assert.ok(generator.data.strength);
  assert.equal(generator.data.generating, false);
  generator.generate();
  assert.equal(generator.data.generatedPassword.length, 16);
  if (requests.length > 1) succeed();
  assert.deepEqual(messages, []);
});

test('跨上下文的 ArrayBuffer 可用，等待时只生成最后选择的 8 位数字', async t => {
  const { generator, requests, messages } = setup(t);
  generator.attached();
  generator.selectPreset({ currentTarget: { dataset: { id: 'pin' } } });
  generator.onLengthChange({ detail: { value: 8 } });
  assert.equal(requests.length, 1);
  const buf = vm.runInNewContext('new Uint8Array(bytes).buffer', { bytes: randomBytes(64) });
  assert.equal(buf instanceof ArrayBuffer, false);
  requests[0].success({ randomValues: buf });
  await flush();
  assert.match(generator.data.generatedPassword, /^\d{8}$/);
  assert.deepEqual(messages, []);
});

test('短视图不能用底层缓冲区补足种子，自动重试后可恢复', async t => {
  const { generator, requests, messages, Random, succeed } = setup(t);
  generator.attached();
  requests[0].success({ randomValues: new DataView(new ArrayBuffer(80), 8, 16) });
  await flush();
  assert.equal(Random.isSeeded(), false);
  assert.equal(requests.length, 2);
  succeed();
  await flush();
  assert.equal(generator.data.generatedPassword.length, 16);
  assert.deepEqual(messages, []);
});

test('两次失败不生成密码，手动重试可以恢复', async t => {
  const { generator, requests, messages, Random, succeed } = setup(t);
  generator.attached();
  requests[0].fail();
  await flush();
  requests[1].fail();
  await flush();
  assert.equal(Random.isSeeded(), false);
  assert.equal(generator.data.generatedPassword, '');
  assert.equal(generator.data.generating, false);
  assert.equal(messages.length, 1);
  const pending = generator.generate();
  succeed();
  await pending;
  assert.equal(generator.data.generatedPassword.length, 16);
});

test('请求超时会重试，迟到的回调无效', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { generator, requests, Random, succeed } = setup(t);
  generator.attached();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(requests.length, 2);
  succeed(requests[0]);
  assert.equal(Random.isSeeded(), false);
  succeed(requests[1]);
  await flush();
  assert.equal(generator.data.generatedPassword.length, 16);
});

test('等待时选择历史密码或卸载组件，回调不覆盖选择或更新页面', async t => {
  const { generator, succeed } = setup(t);
  generator.attached();
  generator.selectFromHistory({ currentTarget: { dataset: { password: 'test-history' } } });
  const detached = { ...generator, data: { ...generator.data } };
  detached.attached();
  detached.detached();
  detached.setData = () => assert.fail('组件已卸载');
  succeed();
  await flush();
  assert.equal(generator.data.generatedPassword, 'test-history');
});

test('详情页确认替换后等待随机源，只保存一次', async t => {
  const { detail, updates, succeed } = setup(t);
  detail.regeneratePassword();
  detail.regeneratePassword();
  assert.deepEqual(updates, []);
  succeed();
  await flush();
  assert.deepEqual(updates, [{ id: 'test', length: 20 }]);
});

test('离开详情页或密码库上锁后，迟到的回调不能替换密码', async t => {
  const { detail, updates, succeed, app } = setup(t);
  detail.regeneratePassword();
  detail.onHide();
  succeed();
  await flush();
  assert.deepEqual(updates, []);
  detail.regeneratePassword();
  app.ensureUnlocked = () => false;
  await flush();
  assert.deepEqual(updates, []);
});
