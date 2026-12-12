/**
 * 生成“工具结果长什么样”的真实文本：走 index.js 的 apply → execute → render，
 * 只把 fetch 换成固定样例数据。输出给文档/预览图用，不联网。
 *
 * 运行：node scripts/preview-text.mjs
 */
import { apply } from '../index.js'

process.env.ALIBABA_CLOUD_ACCESS_KEY_ID = 'LTAI5tExample'
process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET = 'example'

const iso = (days) => new Date(Date.now() + days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z')

const COUPONS = [
  { CashCouponId: 1, CashCouponNo: 'Q-7f3c2a91d8e04', Status: 'Available', NominalValue: '300.00', Balance: '300.00', EffectiveTime: iso(-25), ExpiryTime: iso(6), ApplicableProducts: 'ECS 云服务器', ApplicableScenarios: '按量付费、新购', Description: '' },
  { CashCouponId: 2, CashCouponNo: 'Q-2b8e5f6a0c173', Status: 'Available', NominalValue: '200.00', Balance: '86.40', EffectiveTime: iso(-60), ExpiryTime: iso(21), ApplicableProducts: '通用', ApplicableScenarios: '全部云产品', Description: '' },
  { CashCouponId: 3, CashCouponNo: 'Q-9d1a4c7f33b08', Status: 'Available', NominalValue: '100.00', Balance: '100.00', EffectiveTime: iso(-3), ExpiryTime: iso(58), ApplicableProducts: 'OSS 对象存储', ApplicableScenarios: '按量付费', Description: '' },
  { CashCouponId: 4, CashCouponNo: 'Q-4e6b8d2f9a510', Status: 'Expired', NominalValue: '50.00', Balance: '0.00', EffectiveTime: iso(-200), ExpiryTime: iso(-12), ApplicableProducts: '通用', ApplicableScenarios: '', Description: '' },
]

globalThis.fetch = async () =>
  new Response(JSON.stringify({ Success: true, Code: 'Success', Data: { CashCoupon: COUPONS } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

const registered = []
apply({ tools: { register: (definition) => registered.push(definition) } }, { warnDays: 30 })
const tool = registered[0]

const value = await tool.execute({ action: 'vouchers' }, { signal: new AbortController().signal })
console.log(tool.output.render({ action: 'vouchers' }, value)[0].text)