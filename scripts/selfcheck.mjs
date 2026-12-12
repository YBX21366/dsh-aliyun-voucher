/**
 * 离线自检：不联网、不需要真实 AccessKey。
 *
 * 1) 用阿里云官方文档给出的 V3 签名样例做对拍（canonical request 摘要 + 最终签名）。
 * 2) 用 mock fetch 跑一遍 callBss 的 V3 / V2 两条路径，确认参数拼装与错误翻译。
 *
 * 运行：node scripts/selfcheck.mjs
 */
import { createHash } from 'node:crypto'
import { callBss, parseErrorBody, isoSeconds } from '../lib/bss.js'
import { encodeForm, signV2, signV3 } from '../lib/sign.js'

let failures = 0
const check = (name, actual, expected) => {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) {
    console.log(`      expected: ${expected}`)
    console.log(`      actual  : ${actual}`)
  }
}

// ---------- 1. 官方 V3 签名样例对拍 ----------
// 来源：阿里云 SDK 文档《V3 版本请求体&签名机制》的“验证签名实现”示例。
const sample = signV3({
  accessKeyId: 'YourAccessKeyId',
  accessKeySecret: 'YourAccessKeySecret',
  headers: {
    host: 'ecs.cn-shanghai.aliyuncs.com',
    'x-acs-action': 'RunInstances',
    'x-acs-version': '2014-05-26',
    'x-acs-date': '2023-10-26T10:22:32Z',
    'x-acs-signature-nonce': '3156853299f313e23d1673dc12e1703d',
  },
  body: '',
  method: 'POST',
  uri: '/',
  query: 'ImageId=win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd&RegionId=cn-shanghai',
})
check(
  'V3 canonical request digest',
  createHash('sha256').update(sample.canonicalRequest, 'utf8').digest('hex'),
  '7ea06492da5221eba5297e897ce16e55f964061054b7695beedaac1145b1e259',
)
check(
  'V3 signature',
  sample.signature,
  '06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0',
)
check(
  'V3 authorization header',
  sample.headers.authorization,
  'ACS3-HMAC-SHA256 Credential=YourAccessKeyId,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0',
)

// ---------- 2. V2 形状自检（与 V3 用同一份参数，校验可复现性） ----------
const v2 = signV2({
  params: { Action: 'QueryCashCoupons', Version: '2017-12-14' },
  accessKeyId: 'test-key',
  accessKeySecret: 'test-secret',
  timestamp: '2026-01-01T00:00:00Z',
  nonce: 'fixed-nonce',
  method: 'GET',
  uri: '/',
})
const v2Again = signV2({
  params: { Action: 'QueryCashCoupons', Version: '2017-12-14' },
  accessKeyId: 'test-key',
  accessKeySecret: 'test-secret',
  timestamp: '2026-01-01T00:00:00Z',
  nonce: 'fixed-nonce',
  method: 'GET',
  uri: '/',
})
check('V2 签名可复现', v2.signature, v2Again.signature)
check('V2 query 带 Signature', v2.query.includes('Signature='), true)
check('V2 stringToSign 前缀', v2.stringToSign.startsWith('GET&%2F&'), true)

// ---------- 3. callBss：V3 成功路径 + 参数形态 ----------
const seen = []
const okFetch = async (url, init) => {
  seen.push({ url, init })
  return new Response(JSON.stringify({ Success: true, Code: 'Success', Data: { CashCoupon: [] } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}
const success = await callBss({
  action: 'QueryCashCoupons',
  params: {},
  credentials: { accessKeyId: 'ak', accessKeySecret: 'sk' },
  fetchImpl: okFetch,
  now: '2026-01-01T00:00:00Z',
  signatureVersion: 'v3',
})
check('V3 走 POST 到 endpoint 根路径', seen[0].url, 'https://business.aliyuncs.com/')
check('V3 请求头带 x-acs-action', seen[0].init.headers['x-acs-action'], 'QueryCashCoupons')
check('V3 请求头带 x-acs-version', seen[0].init.headers['x-acs-version'], '2017-12-14')
check('V3 空参数无请求体', seen[0].init.body, undefined)
check('V3 成功返回 Success', success.Success, true)
check('V3 时间戳秒级', seen[0].init.headers['x-acs-date'], '2026-01-01T00:00:00Z')

// ---------- 4. callBss：auto 在签名类错误时退回 V2 ----------
let attempts = 0
const fallbackFetch = async (url, init) => {
  attempts += 1
  if (init.method === 'POST') {
    return new Response(
      '<Error><Code>SignatureDoesNotMatch</Code><Message>bad signature</Message><RequestId>R1</RequestId></Error>',
      { status: 400, headers: { 'content-type': 'text/xml' } },
    )
  }
  return new Response(JSON.stringify({ Success: true, Data: { CashCoupon: [] } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}
await callBss({
  action: 'QueryCashCoupons',
  params: {},
  credentials: { accessKeyId: 'ak', accessKeySecret: 'sk' },
  fetchImpl: fallbackFetch,
  now: '2026-01-01T00:00:00Z',
  signatureVersion: 'auto',
})
check('auto 模式先 V3 再 V2（共两次）', attempts, 2)

// ---------- 5. 错误体解析 ----------
check('XML 错误体解析 Code', parseErrorBody('<Error><Code>NotAuthorized</Code><Message>x</Message><RequestId>R2</RequestId></Error>').code, 'NotAuthorized')
check('JSON 错误体解析 RequestId', parseErrorBody('{"Code":"NotApplicable","Message":"y","RequestId":"R3"}').requestId, 'R3')
check('ISO 秒级格式', isoSeconds('2026-06-01T08:09:10.123Z'), '2026-06-01T08:09:10Z')

// ---------- 6. 表单编码 ----------
check('表单编码保留 ~ 并转义空格', encodeForm({ a: 'x y~z' }), 'a=x%20y~z')

console.log(failures === 0 ? '\n全部通过' : `\n失败 ${failures} 项`)
process.exit(failures === 0 ? 0 : 1)