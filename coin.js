/* 共享金币模块 —— 总网站 / 测量学答题 / 词汇答题 三页同源共用
   统一规则：答对一题 +10 金币；同一题只奖励一次；重置进度后可重新刷；
   兑换扣除金币并生成兑换券，线下兑现。数据存于 localStorage 同一 key。 */
(function () {
  'use strict';

  var KEY = 'wb_quiz_coin_v1';
  var LEGACY_KEY = 'measure_quiz_v1';   // 旧版测量学网站独立存储，仅迁移一次
  var COIN_PER_RIGHT = 10;
  var VOUCHER_NOTE = '请拿此兑换券找本人兑换';

  var PRIZES = [
    { id: 'kiss',   name: '马忻忻香吻一枚',         price: 200,   ico: '💋',  bg: '#fecdd3' },
    { id: 'song',   name: '让比格给你唱首歌',       price: 10086, ico: '🎵',  bg: '#ddd6fe' },
    { id: 'photo',  name: '自选609随机一人大头照',  price: 1000,  ico: '🖼️', bg: '#bae6fd' },
    { id: 'spank',  name: '拍李欣欣屁股一次',       price: 100,   ico: '🖐️', bg: '#fde68a' },
    { id: 'briefs', name: '陈叔内裤或江叔内裤一条', price: 5000,  ico: '🩲',  bg: '#a7f3d0' },
    { id: 'burp',   name: '让猪猪给你表演一个奶嗝', price: 20,    ico: '🥛',  bg: '#fef9c3' }
  ];

  function empty() {
    return { coins: 0, vouchers: [], rewarded: { survey: [], vocab: [] }, earned: 0 };
  }

  function db() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    if (!d || typeof d !== 'object') d = empty();
    if (typeof d.coins !== 'number') d.coins = 0;
    if (typeof d.earned !== 'number') d.earned = 0;
    if (!Array.isArray(d.vouchers)) d.vouchers = [];
    if (!d.rewarded || typeof d.rewarded !== 'object') d.rewarded = { survey: [], vocab: [] };
    if (!Array.isArray(d.rewarded.survey)) d.rewarded.survey = [];
    if (!Array.isArray(d.rewarded.vocab)) d.rewarded.vocab = [];
    return d;
  }

  function save(d) {
    try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {}
  }

  /* 首次加载时把旧版测量学网站的金币与兑换券迁移进统一账户，只执行一次 */
  function migrate() {
    var d = db();
    if (d._migrated) return;
    d._migrated = true;
    try {
      var old = JSON.parse(localStorage.getItem(LEGACY_KEY));
      if (old) {
        if (typeof old.coins === 'number' && old.coins > d.coins) d.coins = old.coins;
        if (Array.isArray(old.vouchers) && !d.vouchers.length) d.vouchers = old.vouchers;
        if (Array.isArray(old.rewardedIds) && !d.rewarded.survey.length) {
          d.rewarded.survey = old.rewardedIds.slice();
        }
      }
    } catch (e) {}
    if (typeof d.earned !== 'number' || d.earned < d.coins) d.earned = d.coins;
    save(d);
  }

  function coins() { return db().coins; }
  function earned() { return db().earned; }
  function vouchers() { return db().vouchers.slice(); }
  function prizes() { return PRIZES.slice(); }

  /* app: 'survey' | 'vocab'; id: 该站内唯一题号。
     同一题只奖励一次，返回本次获得金币数（0 或 10）。 */
  function reward(app, id) {
    var d = db();
    var list = d.rewarded[app] || (d.rewarded[app] = []);
    if (list.indexOf(id) >= 0) return 0;
    list.push(id);
    d.coins += COIN_PER_RIGHT;
    d.earned += COIN_PER_RIGHT;
    save(d);
    return COIN_PER_RIGHT;
  }

  /* 重置某个站点（或某个单元）的奖励记录，使进度清零后能重新赚取金币 */
  function resetReward(app, prefix) {
    var d = db();
    if (!prefix) { d.rewarded[app] = []; }
    else {
      d.rewarded[app] = (d.rewarded[app] || []).filter(function (x) {
        return String(x).indexOf(prefix) !== 0;
      });
    }
    save(d);
  }

  function claimed(app, id) {
    return (db().rewarded[app] || []).indexOf(id) >= 0;
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function nowStr() {
    var n = new Date();
    return n.getFullYear() + '-' + pad(n.getMonth() + 1) + '-' + pad(n.getDate()) +
      ' ' + pad(n.getHours()) + ':' + pad(n.getMinutes());
  }

  /* 兑换：返回 {ok, voucher, msg} */
  function redeem(prizeId) {
    var p = null;
    for (var i = 0; i < PRIZES.length; i++) if (PRIZES[i].id === prizeId) p = PRIZES[i];
    if (!p) return { ok: false, msg: '奖品不存在' };
    var d = db();
    if (d.coins < p.price) return { ok: false, msg: '金币不足，还差 ' + (p.price - d.coins) + ' 金币' };
    d.coins -= p.price;
    var v = {
      id: 'DH' + new Date().getTime().toString().slice(-8),
      prizeId: p.id, name: p.name, price: p.price, time: nowStr(), ico: p.ico
    };
    d.vouchers.unshift(v);
    save(d);
    return { ok: true, voucher: v };
  }

  /* 各站统计，用于门户首页 */
  function stats() {
    var d = db();
    return {
      coins: d.coins,
      earned: d.earned,
      vouchers: d.vouchers.length,
      spent: d.vouchers.reduce(function (a, v) { return a + (v.price || 0); }, 0),
      surveyRight: (d.rewarded.survey || []).length,
      vocabRight: (d.rewarded.vocab || []).length
    };
  }

  migrate();

  window.Coin = {
    COIN_PER_RIGHT: COIN_PER_RIGHT,
    PRIZES: PRIZES,
    VOUCHER_NOTE: VOUCHER_NOTE,
    db: db, save: save, coins: coins, earned: earned, vouchers: vouchers,
    prizes: prizes, reward: reward, resetReward: resetReward, claimed: claimed,
    redeem: redeem, stats: stats, nowStr: nowStr
  };
})();
