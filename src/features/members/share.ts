export function formatMemberShare(username: string, password: string, passwordLabel = '初始密码') {
  return `登录名：${username.trim()}\n${passwordLabel}：${password}`
}
