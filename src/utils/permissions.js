// 角色與權限對照表的單一來源（P6a spec §2）。測試另有一份手抄的預期表，不 import 這裡。
const ROLES = Object.freeze(['admin', 'product_manager', 'marketing', 'support', 'User']);
const STAFF_ROLES = Object.freeze(['admin', 'product_manager', 'marketing', 'support']);

const PERMISSIONS = Object.freeze({
  admin: Object.freeze([
    'product:read', 'product:write', 'changeinfo:read', 'changeinfo:write',
    'promotion:read', 'promotion:write', 'coupon:read', 'coupon:write',
    'member:read', 'order:read', 'order:refund', 'order:cancel',
    'role:write', 'service:reply', 'faq:write',
  ]),
  product_manager: Object.freeze([
    'product:read', 'product:write', 'changeinfo:read', 'changeinfo:write',
  ]),
  marketing: Object.freeze([
    'promotion:read', 'promotion:write', 'coupon:read', 'coupon:write', 'member:read',
  ]),
  support: Object.freeze([
    'product:read', 'changeinfo:read', 'promotion:read', 'coupon:read', 'member:read',
    'order:read', 'order:refund', 'order:cancel', 'service:reply', 'faq:write',
  ]),
  User: Object.freeze([]),
});

// 未知角色回 []；回傳新陣列，呼叫端改動不會影響對照表
function permissionsOf(role) {
  return Object.hasOwn(PERMISSIONS, role) ? [...PERMISSIONS[role]] : [];
}

function hasAnyPermission(role, perms) {
  const own = permissionsOf(role);
  return perms.some((p) => own.includes(p));
}

module.exports = { ROLES, STAFF_ROLES, PERMISSIONS, permissionsOf, hasAnyPermission };
