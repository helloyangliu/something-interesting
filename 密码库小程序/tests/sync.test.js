const test = require('node:test');
const assert = require('node:assert/strict');
const Crypto = require('../utils/crypto');
const Random = require('../utils/random');
Random.__setSeedForTest('ab'.repeat(64));
const Api = require('../utils/api');
const Sync = require('../utils/sync');
const Database = require('../utils/database');
Database.select('cloud');
const prefix = 'vault-dev:tunnel:';
const vaultKey = prefix + Sync.KEYS.VAULT;
const checkKey = prefix + Sync.KEYS.CHECK;
const historyKey = prefix + 'passwordHistory';
const db = new Map();
let remote, saved, failKey, modalChoice, delayUpload;
global.wx = {
  getStorageSync: k => db.has(k) ? db.get(k) : '',
  setStorageSync(k, v) { if (failKey === k) { failKey = null; throw Error('storage full'); } db.set(k, v); },
  showActionSheet(o) { if (modalChoice === undefined) o.fail(); else o.success({tapIndex: modalChoice}); },
  showModal(o) { o.success({confirm: false}); },
  showToast() {}
};
const pwd = 'test-only-password';
const makeVault = items => {
  const check = Crypto.encrypt('PASSWORD_VAULT_V1', pwd);
  const salt = Crypto.getSalt(check);
  return {check, salt, blob: Crypto.encrypt(JSON.stringify(items), pwd, salt)};
};
const one = makeVault([{name: 'fake entry'}]);
const two = makeVault([{name: 'another fake entry'}]);
const app = {globalData: {masterPassword: pwd, isUnlocked: true}, loadPasswords() {}};
let realApp;
Api.getVault = async () => remote;
Api.putVault = async payload => {
  saved = payload;
  if (delayUpload) await delayUpload;
  if ((remote.exists ? remote.revision : 0) !== payload.revision) throw Object.assign(Error('409'), {statusCode: 409});
  remote = {...payload, exists:true, revision:payload.revision+1};
  return {revision: remote.revision};
};
function reset() { db.clear(); remote = {exists:false}; saved = undefined; failKey = null; modalChoice = undefined; delayUpload = undefined; }

test('initial upload and concurrent edits are serialized and latest edit stays dirty until uploaded', async () => {
  reset(); Sync.storeLocal(one);
  let release; delayUpload = new Promise(r => { release = r; });
  const first = Sync.push(app);
  await new Promise(r => setImmediate(r));
  Sync.storeLocal(two);
  const second = Sync.push(app);
  release(); await first; await second;
  assert.equal(remote.blob, two.blob); assert.equal(remote.revision, 2); assert.equal(Sync.isDirty(), false);
});
test('remote conflict kept pending; cancel never overwrites either copy', async () => {
  reset(); Sync.storeLocal(one); remote = {...two, exists:true, revision:3};
  assert.equal((await Sync.push(app)).status, 'conflict_pending');
  modalChoice = 1;
  assert.equal((await Sync.pull(app)).status, 'conflict_pending');
  assert.equal(db.get(vaultKey), one.blob); assert.equal(remote.blob, two.blob); assert.equal(saved, undefined);
});
test('new device restoration validates remote shape and refuses overwrite of existing local data', async () => {
  reset(); remote = {...one, exists:true, revision:4};
  assert.equal(await Sync.restore(), true); assert.equal(db.get(vaultKey), one.blob);
  await assert.rejects(Sync.restore());
  reset(); remote = {exists:true, revision:1, blob:'broken'};
  await assert.rejects(Sync.restore()); assert.equal(db.size, 0);
});
test('failed local write rolls back previous ciphertext and dirty state', () => {
  reset(); Sync.storeLocal(one); failKey = checkKey;
  assert.throws(() => Sync.storeLocal(two)); assert.equal(db.get(vaultKey), one.blob);
  assert.equal(db.get(checkKey), one.check);
});
test('remote encrypted with another password does not replace unlocked local vault', async () => {
  reset(); Sync.storeLocal(one); await Sync.push(app);
  const check = Crypto.encrypt('PASSWORD_VAULT_V1','different-password'); const salt = Crypto.getSalt(check);
  remote = {exists:true, revision:2, check, salt, blob:Crypto.encrypt('[]','different-password',salt)};
  await assert.rejects(Sync.pull(app)); assert.equal(db.get(vaultKey), one.blob);
});
test('unlock rejects corrupt vault instead of loading empty data', () => {
  reset(); Sync.storeLocal(one); db.set(vaultKey, 'corrupt');
  global.App = value => { realApp = value; }; require('../app');
  assert.equal(realApp.unlock(pwd), false); assert.equal(realApp.globalData.isUnlocked, false);
  assert.equal(db.get(vaultKey), 'corrupt');
});
test('generator history migrates to encrypted storage and survives master password change', () => {
  reset(); Sync.storeLocal(one);
  const history = [{password:'synthetic-test-only',time:'test'}];
  db.set(historyKey,history);
  assert.equal(realApp.unlock(pwd), true);
  assert.ok(Crypto.isEncryptedBlob(db.get(historyKey)));
  assert.deepEqual(realApp.loadGeneratorHistory(),history);
  realApp.syncAfterSave = () => {};
  assert.equal(realApp.changeMasterPassword(pwd,'new-test-password').ok,true);
  assert.deepEqual(realApp.loadGeneratorHistory(),history);
  assert.equal(Crypto.decrypt(db.get(historyKey),pwd),'');
  realApp.lock();
});

test('409 during PUT reloads cloud and cancellation preserves both copies', {timeout: 3000}, async () => {
  reset(); Sync.storeLocal(one);
  let release;
  delayUpload = new Promise(r => { release = r; });
  const first = Sync.push(app);
  await new Promise(r => setImmediate(r));
  remote = {...two, exists: true, revision: 1};
  const original = wx.showActionSheet;
  let prompts = 0;
  wx.showActionSheet = o => { prompts++; o.fail(); };
  try {
    release();
    assert.equal((await first).status, 'conflict_pending');
    assert.equal(prompts, 1);
    assert.equal(db.get(vaultKey), one.blob);
    assert.equal(remote.blob, two.blob);
    assert.equal(Sync.isDirty(), true);
    assert.equal((await Sync.push(app)).status, 'conflict_pending');
  } finally { wx.showActionSheet = original; }
});

test('local choice uses original keys offline and isolates the cloud cache', async () => {
  reset();
  Sync.storeLocal(one);
  remote = {exists: false};
  assert.equal(realApp.selectDatabase('local'), true);
  assert.equal(realApp.isInitialized(), false);
  assert.equal(await Sync.restore(), false);
  Sync.storeLocal(two);
  assert.equal(db.get(Sync.KEYS.VAULT), two.blob);
  assert.equal(Sync.isDirty(), false);
  assert.equal((await Sync.push(realApp)).status, 'local');
  assert.equal((await realApp.syncNow()).status, 'local');
  assert.equal(saved, undefined);
  assert.equal(realApp.unlock(pwd), true);
  assert.deepEqual(realApp.globalData.passwords.map(item => item.name), ['another fake entry']);
  assert.equal(realApp.selectDatabase('cloud'), true);
  assert.equal(realApp.globalData.isUnlocked, false);
  assert.deepEqual(realApp.globalData.passwords, []);
  assert.equal(db.get(vaultKey), one.blob);
  assert.equal(Sync.isDirty(), true);
  const upload = Sync.push(app);
  assert.equal(realApp.selectDatabase('local'), false);
  await upload;
  assert.equal(saved.blob, one.blob);
  assert.equal(db.get(Sync.KEYS.VAULT), two.blob);
});
