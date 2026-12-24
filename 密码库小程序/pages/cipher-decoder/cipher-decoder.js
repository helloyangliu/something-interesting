// pages/cipher-decoder/cipher-decoder.js
var cipher = require('../../utils/cipher.js');
var passwordUtil = require('../../utils/password.js');
var app = getApp();

// 破译（解码）可选类型
var DECODE_TYPES = [
  { id: 'auto',    name: '自动识别' },
  { id: 'morse',   name: '摩斯密码' },
  { id: 'base64',  name: 'Base64' },
  { id: 'url',     name: 'URL编码' },
  { id: 'hex',     name: '十六进制' },
  { id: 'binary',  name: '二进制' },
  { id: 'caesar',  name: '凯撒位移' },
  { id: 'reverse', name: '倒序' }
];

// 编码可选类型（把明文变乱码也支持，万一主人想反着玩）
var ENCODE_TYPES = [
  { id: 'morse',   name: '摩斯密码' },
  { id: 'base64',  name: 'Base64' },
  { id: 'url',     name: 'URL编码' },
  { id: 'hex',     name: '十六进制' },
  { id: 'binary',  name: '二进制' },
  { id: 'reverse', name: '倒序' }
];

var DECODE_FNS = {
  morse: cipher.decodeMorse,
  base64: cipher.base64Decode,
  url: cipher.urlDecode,
  hex: cipher.decodeHex,
  binary: cipher.decodeBinary,
  caesar: null, // 凯撒单独处理（多候选）
  reverse: cipher.reverseText
};

var ENCODE_FNS = {
  morse: cipher.encodeMorse,
  base64: cipher.base64Encode,
  url: cipher.urlEncode,
  hex: cipher.encodeHex,
  binary: cipher.encodeBinary,
  reverse: cipher.reverseText
};

Page({
  data: {
    isDark: false,
    mode: 'decode',                 // decode | encode
    decodeTypes: DECODE_TYPES,
    encodeTypes: ENCODE_TYPES,
    typeId: 'auto',
    inputText: '',
    results: [],                    // [{ id, name, text, selected }]
    selectedIndex: -1,
    formatted: '',
    strength: null,
    format: {
      letterCase: 'keep',           // keep | upper | lower
      stripSpaces: false,
      alnumOnly: false,
      spaceToSymbol: false
    },
    maxLength: ''
  },

  onLoad: function () {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
  },

  onShow: function () {
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
  },

  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  // ---------------- 输入与选择 ----------------

  onInput: function (e) {
    this.setData({ inputText: e.detail.value, results: [], selectedIndex: -1, formatted: '', strength: null });
  },

  switchMode: function (e) {
    var mode = e.currentTarget.dataset.mode;
    this.setData({
      mode: mode,
      typeId: mode === 'decode' ? 'auto' : 'morse',
      results: [], selectedIndex: -1, formatted: '', strength: null
    });
  },

  selectType: function (e) {
    this.setData({ typeId: e.currentTarget.dataset.id, results: [], selectedIndex: -1, formatted: '', strength: null });
  },

  selectResult: function (e) {
    var idx = e.currentTarget.dataset.index;
    this.setData({ selectedIndex: idx });
    this.applyFormat();
  },

  // ---------------- 破译 / 编码 ----------------

  run: function () {
    var text = (this.data.inputText || '').trim();
    if (!text) {
      wx.showToast({ title: '先把乱码粘进来', icon: 'none' });
      return;
    }

    var results = this.data.mode === 'decode' ? this.doDecode(text) : this.doEncode(text);

    if (results.length === 0) {
      this.setData({ results: [], selectedIndex: -1, formatted: '', strength: null });
      wx.showToast({ title: '没破出来，换个人话输入', icon: 'none' });
      return;
    }

    var patch = { results: results };
    // 只有一个结果时直接选中
    if (results.length === 1) {
      patch.selectedIndex = 0;
    } else {
      patch.selectedIndex = -1;
    }
    this.setData(patch);
    if (results.length === 1) this.applyFormat();
  },

  doDecode: function (text) {
    var typeId = this.data.typeId;
    var out = [];

    if (typeId === 'auto') {
      out = cipher.decodeAll(text);
    } else if (typeId === 'caesar') {
      var candidates = cipher.caesarCandidates(text);
      out = candidates.map(function (c) {
        return { id: 'caesar', name: '位移 ' + c.shift, text: c.text };
      });
      if (out.length === 0) {
        var rot = cipher.decodeROT13(text);
        if (rot && rot !== text) out.push({ id: 'caesar', name: '位移 13 (ROT13)', text: rot });
      }
    } else {
      var fn = DECODE_FNS[typeId];
      var decoded = null;
      try { decoded = fn(text); } catch (e) { decoded = null; }
      if (decoded && decoded !== text) {
        out.push({ id: typeId, name: this.typeName(typeId), text: decoded });
      }
    }
    return out;
  },

  doEncode: function (text) {
    var fn = ENCODE_FNS[this.data.typeId];
    if (!fn) return [];
    var encoded = fn(text);
    if (!encoded) return [];
    return [{ id: this.data.typeId, name: this.typeName(this.data.typeId), text: encoded }];
  },

  typeName: function (id) {
    var all = DECODE_TYPES.concat(ENCODE_TYPES);
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id) return all[i].name;
    }
    return id;
  },

  // ---------------- 格式整理 ----------------

  setLetterCase: function (e) {
    this.setData({ 'format.letterCase': e.currentTarget.dataset.value });
    this.applyFormat();
  },

  toggleFormat: function (e) {
    var field = e.currentTarget.dataset.field;
    var patch = {};
    patch['format.' + field] = !this.data.format[field];
    this.setData(patch);
    this.applyFormat();
  },

  onMaxLengthInput: function (e) {
    var v = parseInt(e.detail.value, 10);
    this.setData({ maxLength: isNaN(v) ? '' : v });
    this.applyFormat();
  },

  applyFormat: function () {
    var idx = this.data.selectedIndex;
    if (idx < 0 || !this.data.results[idx]) {
      this.setData({ formatted: '', strength: null });
      return;
    }
    var raw = this.data.results[idx].text;
    var opt = {
      letterCase: this.data.format.letterCase,
      stripSpaces: this.data.format.stripSpaces,
      alnumOnly: this.data.format.alnumOnly,
      spaceToSymbol: this.data.format.spaceToSymbol,
      symbol: '-',
      maxLength: this.data.maxLength ? parseInt(this.data.maxLength, 10) : 0
    };
    var formatted = cipher.formatPassword(raw, opt);
    this.setData({
      formatted: formatted,
      strength: formatted ? passwordUtil.checkPasswordStrength(formatted) : null
    });
  },

  // ---------------- 复制 / 存入 ----------------

  copyResult: function () {
    if (!this.data.formatted) {
      wx.showToast({ title: '先破译出结果再说', icon: 'none' });
      return;
    }
    var self = this;
    wx.setClipboardData({
      data: this.data.formatted,
      success: function () {
        wx.showToast({ title: '已复制', icon: 'success' });
      }
    });
  },

  saveToVault: function () {
    if (!this.data.formatted) {
      wx.showToast({ title: '先破译出结果再说', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: '/pages/add-password/add-password?pwd=' + encodeURIComponent(this.data.formatted)
    });
  },

  clearAll: function () {
    this.setData({
      inputText: '', results: [], selectedIndex: -1,
      formatted: '', strength: null
    });
  },

  onShareAppMessage: function () {
    return {
      title: '密码库——把密码锁进自己口袋',
      path: '/pages/index/index'
    };
  },

  onShareTimeline: function () {
    return { title: '密码库——把密码锁进自己口袋' };
  }
});
