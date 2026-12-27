// utils/api.js - 云端接口封装（wx.request）
//
// BASE_URL：开发阶段可以填 http://IP:端口，但必须在微信开发者工具里
//           「详情 - 本地设置」勾选「不校验合法域名」。
//           正式发布必须换成已备案的 https 域名，并在公众平台配置 request 合法域名。

var BASE_URL = 'http://47.110.47.64:3000';
var TOKEN_KEY = 'vault_api_token';
var TIMEOUT = 10000;

function request(method, path, data) {
  return new Promise(function (resolve, reject) {
    var header = { 'content-type': 'application/json' };
    var token = '';
    try { token = wx.getStorageSync(TOKEN_KEY) || ''; } catch (e) { token = ''; }
    if (token) header.Authorization = 'Bearer ' + token;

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
          try { wx.removeStorageSync(TOKEN_KEY); } catch (e) {}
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
  return new Promise(function (resolve, reject) {
    wx.login({
      success: function (r) {
        if (!r || !r.code) {
          reject(new Error('wx.login 没有返回 code'));
          return;
        }
        request('POST', '/auth/login', { code: r.code }).then(function (d) {
          try { wx.setStorageSync(TOKEN_KEY, d.token); } catch (e) {}
          resolve(d.token);
        }).catch(reject);
      },
      fail: function (e) {
        reject(new Error(e && e.errMsg ? e.errMsg : 'wx.login 失败'));
      }
    });
  });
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
