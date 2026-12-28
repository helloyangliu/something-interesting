// Isolated development copy. No public HTTP endpoint or fallback.
var profile = require('./local-profile.js');
var local = profile.mode === 'local';
var BASE_URL = local ? 'http://127.0.0.1:17361' : 'http://127.0.0.1:17362';
var TOKEN_KEY = 'vault-dev:' + profile.mode + ':token';
function isSimulator() {
  try {
    var info = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync();
    return (local || profile.mode === 'tunnel') && info.platform === 'devtools' &&
      wx.getAccountInfoSync().miniProgram.envVersion === 'develop';
  } catch (e) { return false; }
}
var TIMEOUT = 25000;
var loginPending = null;

function request(method, path, data) {
  return new Promise(function (resolve, reject) {
    if (!isSimulator()) return reject(new Error('仅支持本机微信开发者工具联调'));
    var header = { 'content-type': 'application/json' };
    var token = '';
    try { token = wx.getStorageSync(TOKEN_KEY) || ''; } catch (e) { token = ''; }
    if (token && path !== '/auth/login') header.Authorization = 'Bearer ' + token;

    wx.request({
      url: BASE_URL + path,
      method: method,
      data: data || {},
      header: header,
      timeout: TIMEOUT,
      success: function (res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
          return;
        }
        if (res.statusCode === 401) {
          try { if (wx.getStorageSync(TOKEN_KEY) === token) wx.removeStorageSync(TOKEN_KEY); } catch (e) {}
        }
        var err = new Error((res.data && res.data.error) || ('HTTP ' + res.statusCode));
        err.statusCode = res.statusCode;
        err.data = res.data;
        reject(err);
      },
      fail: function (e) {
        reject(new Error(e && e.errMsg ? e.errMsg : '网络请求失败'));
      }
    });
  });
}

// 本机使用临时配对码，隧道模式才调用微信登录。
function login() {
  if (loginPending) return loginPending;
  loginPending = new Promise(function (resolve, reject) {
    if (!isSimulator()) return reject(new Error('仅支持本机模拟器'));
    var performLogin = local ? function (opts) { opts.success({ code: profile.code }); } : function (opts) { wx.login(opts); };
    performLogin({
      success: function (r) {
        if (!r || !r.code) {
          reject(new Error('wx.login 没有返回 code'));
          return;
        }
        request('POST', '/auth/login', { code: r.code }).then(function (d) {
          if (!d || typeof d.token !== 'string' || !d.token) throw new Error('Invalid login response');
          wx.setStorageSync(TOKEN_KEY, d.token);
          resolve(d.token);
        }).catch(reject);
      },
      fail: function (e) {
        reject(new Error(e && e.errMsg ? e.errMsg : 'wx.login 失败'));
      }
    });
  });
  loginPending = loginPending.then(function (value) { loginPending = null; return value; }, function (err) { loginPending = null; throw err; });
  return loginPending;
}

// 带登录态的请求；token 过期（401）时自动重新登录一次
function authed(method, path, data) {
  var token = '';
  try { token = wx.getStorageSync(TOKEN_KEY) || ''; } catch (e) {}
  return (token ? Promise.resolve() : login()).then(function () {
    return request(method, path, data).catch(function (err) {
      if (err.statusCode !== 401) throw err;
      return login().then(function () { return request(method, path, data); });
    });
  });
}

module.exports = {
  BASE_URL: BASE_URL,
  getVault: function () { return authed('GET', '/vault'); },
  putVault: function (payload) { return authed('PUT', '/vault', payload); }
};
