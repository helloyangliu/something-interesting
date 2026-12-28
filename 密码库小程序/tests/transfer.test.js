const test = require('node:test');
const assert = require('node:assert/strict');
const Crypto = require('../utils/crypto');
const Api = require('../utils/api');
const Sync = require('../utils/sync');
const Database = require('../utils/database');
const { VAULT, CHECK, SALT, REV, DIRTY } = Sync.KEYS;
const cloud = Database.prefix('cloud');
const localPassword = 'test-local-only', cloudPassword = 'test-cloud-only';
const db = new Map();
let app, page, remote, requests, failKey, messages;
global.App = definition => { app = definition; };
global.getApp = () => app;
global.Page = definition => { page = definition; };
global.wx = {
  getStorageSync: key => db.get(key) ?? '',
  setStorageSync(key, value) {
    if (key === failKey) { failKey = null; throw Error('storage full'); }
    db.set(key, value);
  },
  showModal: options => messages.push(options)
};
require('../app');
require('../pages/settings/settings');
function entry(name, password, id = name) {
  return app.normalizeEntry({ name, username: 'test', password, id });
}
function vault(items, password) {
  const check = Crypto.encrypt('PASSWORD_VAULT_V1', password);
  const salt = Crypto.getSalt(check);
  return { check, salt, blob: Crypto.encrypt(items, password, salt) };
}
const local = vault([entry('local', 'a'), entry('shared', 'old', 'local-id')], localPassword);
const server = vault([entry('cloud', 'b'), entry('shared', 'new', 'cloud-id')], cloudPassword);
const decode = (blob, pwd) => JSON.parse(Crypto.decrypt(blob, pwd));
function store(prefix, snap) {
  db.set(prefix + CHECK, snap.check);
  db.set(prefix + VAULT, snap.blob);
  db.set(prefix + SALT, snap.salt);
  db.set(prefix + DIRTY, false);
  if (prefix) db.set(prefix + REV, 3);
}
function setup(active = 'local', localVault = local, cloudVault = server) {
  db.clear(); requests = []; messages = []; failKey = null;
  if (localVault) store('', localVault);
  if (cloudVault) store(cloud, cloudVault);
  remote = cloudVault ? { ...cloudVault, exists: true, revision: 3 } : { exists: false };
  Api.getVault = async () => ({ ...remote });
  Api.putVault = async payload => {
    requests.push(payload);
    assert.deepEqual(Object.keys(payload).sort(), ['blob', 'check', 'revision', 'salt']);
    assert.equal(Crypto.isEncryptedBlob(payload.blob), true);
    if (payload.revision !== (remote.revision || 0)) throw Object.assign(Error('conflict'), { statusCode: 409 });
    remote = { ...payload, exists: true, revision: payload.revision + 1 };
    return { revision: remote.revision };
  };
  assert.equal(app.selectDatabase(active), true);
  assert.equal(app.unlock(active === 'local' ? localPassword : cloudPassword), true);
  return {
    active: () => true,
    password: async name => name === '本地' ? localPassword : cloudPassword,
    confirm: async () => ({ confirm: true, update: false })
  };
}

for (const active of ['local', 'cloud']) {
  test(active + ' 解锁后下载，保留目标主密码、独有记录、历史和冲突版本', async () => {
    const ui = setup(active);
    db.set('passwordHistory', 'keep');
    const before = { ...remote };
    const result = await Sync.transfer(app, 'download', ui);
    assert.deepEqual(result, { status: 'done', added: 1, updated: 0, skipped: 1 });
    assert.deepEqual(remote, before);
    assert.equal(db.get(cloud + VAULT), server.blob);
    assert.equal(db.get('passwordHistory'), 'keep');
    assert.equal(db.get(CHECK), local.check);
    assert.equal(requests.length, 0);
    const items = decode(db.get(VAULT), localPassword);
    assert.deepEqual(items.map(x => x.password), ['b', 'a', 'old']);
    assert.equal(app.globalData.passwords.length, active === 'local' ? 3 : 2);
    assert.equal(Database.isCloud(), active === 'cloud');
  });

  test(active + ' 解锁后上传，明确选择更新时保留目标 ID，重复上传不写入', async () => {
    const ui = setup(active);
    ui.confirm = async summary => {
      assert.deepEqual(summary, { create: false, total: 2, existing: 2, added: 1, conflicts: 1 });
      return { confirm: true, update: true };
    };
    assert.equal((await Sync.transfer(app, 'upload', ui)).updated, 1);
    assert.equal(remote.check, server.check);
    assert.equal(db.get(VAULT), local.blob);
    assert.equal(db.get(cloud + VAULT), remote.blob);
    assert.equal(db.get(cloud + REV), 4);
    assert.equal(db.get(cloud + DIRTY), false);
    const items = decode(remote.blob, cloudPassword);
    assert.deepEqual(items.map(x => x.password), ['a', 'b', 'old']);
    assert.equal(items[2].id, 'cloud-id');
    assert.equal(app.globalData.passwords.length, active === 'cloud' ? 3 : 2);
    assert.equal((await Sync.transfer(app, 'upload', ui)).status, 'unchanged');
    assert.equal(requests.length, 1);
  });
}

test('首次上传和下载分别新建独立密码库，沿用来源主密码但使用独立盐', async () => {
  let ui = setup('local', local, null);
  assert.equal((await Sync.transfer(app, 'upload', ui)).added, 2);
  assert.notEqual(remote.salt, local.salt);
  assert.equal(requests[0].revision, 0);
  assert.equal(decode(remote.blob, localPassword).length, 2);
  ui = setup('cloud', null, server);
  assert.equal((await Sync.transfer(app, 'download', ui)).added, 2);
  assert.notEqual(db.get(SALT), server.salt);
  assert.equal(decode(db.get(VAULT), cloudPassword).length, 2);
});

test('从服务器读最新数据，不把缓存误作下载来源', async () => {
  const ui = setup();
  remote = { ...vault([entry('latest', 'test-new')], cloudPassword), exists: true, revision: 4 };
  assert.equal((await Sync.transfer(app, 'download', ui)).added, 1);
  assert.equal(app.globalData.passwords[0].name, 'latest');
  assert.equal(db.get(cloud + VAULT), server.blob);
});

test('取消、输错主密码、预览时锁定或切库均不会写入', async () => {
  const ui = setup();
  const before = new Map(db);
  await assert.rejects(Sync.transfer(app, 'upload', { ...ui, password: () => 'incorrect' }), /主密码/);
  assert.equal((await Sync.transfer(app, 'download', { ...ui, confirm: () => null })).status, 'cancelled');
  ui.confirm = () => {
    assert.equal(app.selectDatabase('cloud'), false);
    app.lock();
    return { confirm: true };
  };
  await assert.rejects(Sync.transfer(app, 'upload', ui), /会话/);
  assert.deepEqual(db, before);
  assert.equal(requests.length, 0);
  assert.equal(app.selectDatabase('cloud'), true);
});

test('网络错误、密文损坏、未同步编辑和版本冲突不会覆盖原库', async () => {
  let ui = setup();
  const before = new Map(db);
  Api.getVault = async () => { throw Error('offline'); };
  await assert.rejects(Sync.transfer(app, 'download', ui), /offline/);
  assert.deepEqual(db, before);
  ui = setup();
  remote.revision++;
  remote.blob = remote.blob.slice(0, -3) + 'bad';
  await assert.rejects(Sync.transfer(app, 'download', ui), /校验/);
  assert.deepEqual(db, before);
  db.set(cloud + DIRTY, true);
  await assert.rejects(Sync.transfer(app, 'upload', ui), /同步/);
  assert.equal(requests.length, 0);
  ui = setup();
  ui.confirm = () => { remote.revision++; return { confirm: true }; };
  await assert.rejects(Sync.transfer(app, 'upload', ui), /新版本/);
  assert.deepEqual(db, before);
  assert.equal(remote.blob, server.blob);
});

test('下载写入失败回滚，已提交的上传缓存失败需提示核对', async () => {
  const ui = setup();
  const before = new Map(db);
  failKey = CHECK;
  await assert.rejects(Sync.transfer(app, 'download', ui), /保存失败/);
  assert.deepEqual(db, before);
  failKey = cloud + REV;
  assert.equal((await Sync.transfer(app, 'upload', ui)).status, 'uploaded_pending');
  assert.equal(remote.revision, 4);
  assert.deepEqual(db, before);
});

test('同一账号有多条不同记录时保留各版本，重复下载不会再新增', async () => {
  const variants = vault([entry('shared', 'new-a', 'a'), entry('shared', 'new-b', 'b')], cloudPassword);
  const ui = setup('local', local, variants);
  ui.confirm = () => ({ confirm: true, update: true });
  assert.equal((await Sync.transfer(app, 'download', ui)).added, 2);
  assert.deepEqual(app.globalData.passwords.map(x => x.password), ['new-a', 'new-b', 'a', 'old']);
  assert.equal((await Sync.transfer(app, 'download', ui)).status, 'unchanged');
});

test('预览期间修改本地库会取消传输，上传在途时的新云端编辑不会丢失', async () => {
  let ui = setup();
  ui.confirm = () => {
    app.addPassword({ name: 'later', username: 'test', password: 'latest' });
    return { confirm: true };
  };
  await assert.rejects(Sync.transfer(app, 'download', ui), /变化/);
  assert.equal(decode(db.get(VAULT), localPassword)[0].name, 'later');
  ui = setup('cloud');
  const put = Api.putVault;
  const edit = vault([entry('later', 'latest')], cloudPassword);
  Api.putVault = async payload => {
    const res = await put(payload);
    Sync.storeLocal(edit);
    return res;
  };
  assert.equal((await Sync.transfer(app, 'upload', ui)).status, 'uploaded_pending');
  assert.equal(db.get(cloud + VAULT), edit.blob);
  assert.equal(db.get(cloud + DIRTY), true);
  assert.equal(db.get(cloud + REV), 3);
});

test('来源库为空时不覆盖目标库', async () => {
  const ui = setup('local', vault([], localPassword));
  await assert.rejects(Sync.transfer(app, 'upload', ui), /没有可传输/);
  assert.equal(remote.blob, server.blob);
  assert.equal(requests.length, 0);
});

test('设置页隐藏时取消传输，预览和结果不包含口令', async () => {
  setup();
  const settings = { ...page, data: { ...page.data }, setData(patch) { Object.assign(this.data, patch); } };
  const click = () => settings.transferVault({ currentTarget: { dataset: { direction: 'download' } } });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const cancelled = click();
  await flush();
  assert.equal(settings.data.transferStep, 'password');
  settings.onHide();
  await cancelled;
  assert.equal(settings.data.transferStep, '');
  const transfer = click();
  await flush();
  settings.submitTransferPassword({ detail: { value: { password: cloudPassword } } });
  await flush();
  assert.equal(settings.data.transferStep, 'review');
  assert.ok(!JSON.stringify(settings.data).includes(cloudPassword));
  settings.confirmTransfer();
  await transfer;
  assert.equal(settings.data.stats.total, 3);
  assert.equal(messages[0].title, '下载完成');
  assert.ok(!JSON.stringify(messages).includes(cloudPassword));
});
