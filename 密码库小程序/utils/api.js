// utils/api.js - 云端接口封装（wx.request）
//
// BASE_URL：必须使用证书有效的 HTTPS 服务，并在微信公众平台配置合法域名。
// 当前 IP 是待配置 TLS 的原服务器地址，不代表已经具备 HTTPS 能力。

// Set to the registered HTTPS API domain after TLS is configured on the server.
var BASE_URL = 'https://47.110.47.64:3000';
var TOKEN_KEY = 'vault_api_token';
var TIMEOUT = 10000;
var loginPending = null;

function request(method, path, data) {
  return new Promise(function (resolve, reject) {
    if (!/^https:\/\//i.test(BASE_URL)) return reject(new Error('HTTPS API required'));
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

// 用 wx.login 的 code 换服务端 token
function login() {
  if (loginPending) return loginPending;
  loginPending = new Promise(function (resolve, reject) {
    wx.login({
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
  var first = token ? Promise.resolve() : login();
  return first.then(function () {
    return request(method, path, data);
  }).catch(function (err) {
    if (err.statusCode !== 401) throw err;
    return login().then(function () {
      return request(method, path, data);
    });
  });
}

module.exports = {
  BASE_URL: BASE_URL,
  getVault: function () { return authed('GET', '/vault'); },
  putVault: function (payload) { return authed('PUT', '/vault', payload); }
};
