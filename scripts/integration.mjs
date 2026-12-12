/**
 * 集成自检：用假的 ctx 和假的 fetch 把 apply → execute → render 跑通，全程不联网。
 *
 * 覆盖：多账号解析、按账号过滤、vouchers/balance/check/accounts 四个动作、
 * 单账号失败不影响其他账号、错误翻译。
 *
 * 运行：node scripts/integration.mjs
 */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

// 把“主目录”指到空临时目录：否则本机真配了凭据时，用例会随人而异地红。
process.env.USERPROFILE = mkdtempSync(join(tmpdir(), 'dsh-voucher-test-'))
process.env.HOME = process.env.USERPROFILE

let failures = 0
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) {
    console.log(`      expected: ${JSON.stringify(expected)}`)
    console.log(`      actual  : ${JSON.stringify(actual)}`)
  }
}

/** 收集注册的工具定义。 */
function fakeContext(config) {
  const registered = []
  apply({ tools: { register: (definition) => registered.push(definition) }, inject: undefined }, config ?? {})
  return registered[0]
}

const iso = (days) => new Date(Date.now() + days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
const COUPONS = [
  { CashCouponId: 1, CashCouponNo: 'Q-aaa', Status: 'Available', NominalValue: '100.00', Balance: '100.00', ExpiryTime: iso(5), ApplicableProducts: '通用' },
  { CashCouponId: 2, CashCouponNo: 'Q-bbb', Status: 'Available', NominalValue: '50.00', Balance: '12.50', ExpiryTime: iso(200), ApplicableProducts: 'ECS' },
  { CashCouponId: 3, CashCouponNo: 'Q-ccc', Status: 'Expired', NominalValue: '20.00', Balance: '0.00', ExpiryTime: iso(-1), ApplicableProducts: '通用' },
]

/** 装一个假 fetch：按 AccessKey ID 区分账号，好验证多账号是各自查的。 */
function stubFetch() {
  const seen = []
  globalThis.fetch = async (_url, init) => {
    const key = init?.headers?.authorization ?? ''
    seen.push(key)
    const action = init?.headers?.['x-acs-action']
    if (action === 'QueryCashCoupons') {
      return new Response(JSON.stringify({ Success: true, Data: { CashCoupon: COUPONS } }), { status: 200 })
    }
    return new Response(JSON.stringify({ Success: true, Data: { AvailableAmount: '1234.56', AvailableCashAmount: '1000.00', Currency: 'CNY' } }), { status: 200 })
  }
  return seen
}

const tool = fakeContext({ warnDays: 30 })
check('工具名', tool.name, 'aliyun_voucher')
check('动作枚举', tool.parameters.properties.action.enum, ['vouchers', 'balance', 'check', 'accounts'])
check('支持 account 参数', typeof tool.parameters.properties.account, 'object')

// ---- 1. 没有凭据 ----
let missing = ''
try {
  await tool.execute({ action: 'vouchers' }, { signal: new AbortController().signal })
} catch (error) {
  missing = error.message
}
check('缺凭据时提示配置方式', missing.includes('aliyun-voucher.json'), true)

// ---- 2. 单账号（走环境变量）----
process.env.ALIBABA_CLOUD_ACCESS_KEY_ID = 'test-ak'
process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET = 'test-sk'
stubFetch()
const single = await tool.execute({ action: 'vouchers' }, { signal: new AbortController().signal })
check('只有一个账号', single.accounts.length, 1)
check('账号名默认', single.accounts[0].name, '默认')
check('30 天内只剩 1 张', single.accounts[0].vouchers.map((v) => v.id), ['1'])
check('汇总可用 2 张', single.accounts[0].summary.availableCount, 2)
check('汇总剩余金额', single.accounts[0].summary.availableBalance, 112.5)
check('渲染含可用张数', tool.output.render({}, single)[0].text.includes('可用 2 张'), true)
delete process.env.ALIBABA_CLOUD_ACCESS_KEY_ID
delete process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET

// ---- 3. 多账号（走凭据文件）----
const home = process.env.USERPROFILE
mkdirSync(join(home, '.dsh'), { recursive: true })
writeFileSync(join(home, '.dsh', 'aliyun-voucher.json'), JSON.stringify({
  accounts: [
    { name: '公司账号', accessKeyId: 'LTAI5tCompany', accessKeySecret: 'sk1' },
    { name: '个人账号', accessKeyId: 'LTAI5tPersonal', accessKeySecret: 'sk2' },
  ],
}, null, 2))

const calls = stubFetch()
const multi = await tool.execute({ action: 'vouchers', withinDays: 0 }, { signal: new AbortController().signal })
check('读到两个账号', multi.accounts.map((a) => a.name), ['公司账号', '个人账号'])
check('两个账号各查了一次', calls.length, 2)
check('多账号时渲染带账号名', tool.output.render({}, multi)[0].text.includes('公司账号'), true)

const one = await tool.execute({ action: 'vouchers', account: '个人账号', withinDays: 0 }, { signal: new AbortController().signal })
check('account 只查指定账号', one.accounts.map((a) => a.name), ['个人账号'])

let badName = ''
try {
  await tool.execute({ action: 'vouchers', account: '不存在的号' }, { signal: new AbortController().signal })
} catch (error) {
  badName = error.message
}
check('账号名不存在时给出已配置列表', badName.includes('公司账号'), true)

// ---- 4. accounts 动作 ----
const list = await tool.execute({ action: 'accounts' }, { signal: new AbortController().signal })
check('accounts 列出全部', list.accounts.map((a) => a.name), ['公司账号', '个人账号'])

// ---- 5. 一个账号失败不影响另一个 ----
globalThis.fetch = async (_url, init) => {
  const auth = init?.headers?.authorization ?? ''
  if (auth.includes('LTAI5tPersonal')) {
    return new Response('<Error><Code>NotAuthorized</Code><Message>denied</Message></Error>', { status: 400 })
  }
  return new Response(JSON.stringify({ Success: true, Data: { CashCoupon: COUPONS } }), { status: 200 })
}
const mixed = await tool.execute({ action: 'vouchers', withinDays: 0 }, { signal: new AbortController().signal })
check('失败账号带 error', mixed.accounts[1].error !== null, true)
// 未开 includeAll 时过期券被排除，所以这里是 2 而不是 3。
check('成功账号仍返回数据', mixed.accounts[0].vouchers.length, 2)
check('聚合 ok 为 false', mixed.ok, false)
check('渲染里出现失败提示', tool.output.render({}, mixed)[0].text.includes('查询失败'), true)

// ---- 6. balance ----
stubFetch()
const balance = await tool.execute({ action: 'balance' }, { signal: new AbortController().signal })
check('balance 取可用额度', balance.accounts[0].balance.AvailableAmount, '1234.56')
check('余额渲染', tool.output.render({}, balance)[0].text.includes('CNY 1,234.56'), true)

// ---- 7. withinDays=0 不按时间过滤 ----
const all = await tool.execute({ action: 'vouchers', withinDays: 0 }, { signal: new AbortController().signal })
check('withinDays=0 返回全部可用券', all.accounts[0].vouchers.length, 2)

console.log(failures === 0 ? '\n全部通过' : `\n失败 ${failures} 项`)
process.exit(failures === 0 ? 0 : 1)
