const resStatus = require('../utils/resStatus');
const { hasAnyPermission } = require('../utils/permissions');

// 後台路由的權限守衛：req.user.role（auth 以 DB 為準）擁有其中任一權限才放行
function requirePermission(...perms) {
  if (perms.length === 0) {
    throw new Error('requirePermission 至少需要一個權限');
  }
  const guard = (req, res, next) => {
    if (!hasAnyPermission(req.user?.role, perms)) {
      return resStatus({ res, status: 403, message: '您沒有權限進行此操作' });
    }
    next();
  };
  // 供測試比對路由實際掛的權限字串；不影響守衛行為
  guard.perms = perms;
  return guard;
}

module.exports = requirePermission;
