// 本地库沿用原项目的存储键，云端缓存沿用已有的隧道命名空间。
var cloud = false;
var pending = 0;

function select(database) {
  if (database !== 'local' && database !== 'cloud') return false;
  if (pending) return false;
  cloud = database === 'cloud';
  return true;
}

function runCloud(task, explicitTransfer) {
  if (!cloud && !explicitTransfer) return Promise.resolve({ status: 'local' });
  // 从排队开始到写回结束都禁止切库，避免同步结果写入另一套库。
  pending++;
  function done() { pending--; }
  var result = Promise.resolve().then(task);
  result.then(done, done);
  return result;
}

module.exports = {
  select: select,
  runCloud: runCloud,
  isCloud: function () { return cloud; },
  prefix: function (database) {
    var useCloud = database === undefined ? cloud : database === 'cloud';
    return useCloud ? 'vault-dev:tunnel:' : '';
  }
};
