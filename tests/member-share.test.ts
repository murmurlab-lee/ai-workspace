import assert from 'node:assert/strict'
import test from 'node:test'
import { formatMemberShare } from '../src/features/members/share.ts'

test('成员分享仅包含登录名和初始密码两行纯文本', () => {
  assert.equal(formatMemberShare('  lili  ', 'initial-pass'), '登录名：lili\n初始密码：initial-pass')
})

test('成员分享保留密码中的空格和符号', () => {
  assert.equal(formatMemberShare('member', ' pass word! '), '登录名：member\n初始密码： pass word! ')
})
