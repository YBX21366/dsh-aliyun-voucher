/**
 * 把面板的**真实渲染代码**跑成静态 HTML，用于文档截图。
 *
 * 做法：用一个极简 React 垫片（createElement + useState/useEffect 桩）加载 client.js，
 * 从 apply() 里捕获 VoucherPanel，再用真实形状的数据渲染成 HTML。
 * 所以出来的东西就是组件的真实输出，不是另画一遍。
 *
 * 运行：node scripts/preview-panel.mjs
 * 产物：docs/panel-preview.html（已配置）、docs/panel-preview-setup.html（未配置）
 */
import fs from 'node:fs'
import { readState } from '../lib/web-api.js'

const OUT_DIR = new URL('../docs/', import.meta.url)
const THEME_CSS = new URL('../docs/preview-theme.css', import.meta.url)
const CLIENT_JS = new URL('../client.js', import.meta.url)

/* ---------- 一份真实形状的样例数据 ---------- */
const iso = (days) => new Date(Date.now() + days * 86_400_000).toISOString()
const COUPONS = [
  { CashCouponId: 1, CashCouponNo: 'Q-7f3c2a91d8e04', Status: 'Available', NominalValue: '300.00', Balance: '300.00', ExpiryTime: iso(6), ApplicableProducts: 'ECS 云服务器' },
  { CashCouponId: 2, CashCouponNo: 'Q-2b8e5f6a0c173', Status: 'Available', NominalValue: '200.00', Balance: '86.40', ExpiryTime: iso(21), ApplicableProducts: '通用' },
  { CashCouponId: 3, CashCouponNo: 'Q-9d1a4c7f33b08', Status: 'Available', NominalValue: '100.00', Balance: '100.00', ExpiryTime: iso(58), ApplicableProducts: 'OSS 对象存储' },
  { CashCouponId: 4, CashCouponNo: 'Q-4e6b8d2f9a510', Status: 'Expired', NominalValue: '50.00', Balance: '0.00', ExpiryTime: iso(-12), ApplicableProducts: '通用' },
]

globalThis.fetch = async (_url, init) => {
  if (init?.headers?.['x-acs-action'] === 'QueryCashCoupons') {
    return new Response(JSON.stringify({ Success: true, Data: { CashCoupon: COUPONS } }), { status: 200 })
  }
  return new Response(JSON.stringify({ Success: true, Data: { AvailableAmount: '10486.20', AvailableCashAmount: '10486.20', Currency: 'CNY' } }), { status: 200 })
}
process.env.ALIBABA_CLOUD_ACCESS_KEY_ID = 'LTAI5tExampleKey9f2e'
process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET = 'x'

const settings = { endpoint: 'business.aliyuncs.com', warnDays: 30, timeZone: 'Asia/Shanghai', signatureVersion: 'v3' }
const readyState = await readState(settings)

/* ---------- 极简 React 垫片 ---------- */
let hookValues = null
let hookIndex = 0
const ReactShim = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity) }
  },
  useState(init) {
    const index = hookIndex++
    if (hookValues && index < hookValues.length) return [hookValues[index], () => {}]
    return [typeof init === 'function' ? init() : init, () => {}]
  },
  useEffect() {},
  useCallback(fn) { return fn },
}

const require = (name) => {
  if (name === 'react') return ReactShim
  throw new Error('unexpected require: ' + name)
}

let definition = null
const fakeWindow = { __ModuleLoader__: { load: (value) => { definition = value } } }
new Function('window', 'document', 'require', 'fetch', fs.readFileSync(CLIENT_JS, 'utf8'))(
  fakeWindow,
  { baseURI: 'http://127.0.0.1:61172/' },
  require,
  globalThis.fetch,
)

let Panel = null
definition.factory(require).apply({
  effect: (fn) => fn(),
  slots: { inject: (_name, fn) => fn(), register: (_options, component) => { Panel = component } },
})
if (Panel === null) throw new Error('没有从 apply() 里捕获到面板组件')

/* ---------- 渲染成 HTML ---------- */
const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const kebab = (key) => key.replace(/[A-Z]/g, (char) => '-' + char.toLowerCase())
const UNITLESS = new Set(['fontWeight', 'opacity', 'flex', 'flexGrow', 'flexShrink', 'lineHeight', 'zIndex', 'order'])
const styleAttr = (style) => Object.entries(style || {})
  .map(([key, value]) => `${kebab(key)}:${typeof value === 'number' && !UNITLESS.has(key) ? `${value}px` : value}`)
  .join(';')

function renderNode(node) {
  if (node === null || node === undefined || node === false) return ''
  if (Array.isArray(node)) return node.map(renderNode).join('')
  if (typeof node === 'string' || typeof node === 'number') return esc(node)
  if (typeof node.type === 'function') {
    const savedHooks = hookValues
    const savedIndex = hookIndex
    if (node.type !== Panel) hookValues = null
    hookIndex = 0
    const output = node.type(node.props)
    hookValues = savedHooks
    hookIndex = savedIndex
    return renderNode(output)
  }
  const { props, children } = node
  const attrs = []
  if (props.style) attrs.push(`style="${esc(styleAttr(props.style))}"`)
  if (props.title) attrs.push(`title="${esc(props.title)}"`)
  for (const key of ['placeholder', 'type', 'value']) {
    if (props[key] !== undefined && props[key] !== '') attrs.push(`${key}="${esc(props[key])}"`)
  }
  return `<${node.type}${attrs.length > 0 ? ` ${attrs.join(' ')}` : ''}>${children.map(renderNode).join('')}</${node.type}>`
}

/**
 * 渲染一整页：标题 + 面板 + 列表行。
 * @param {object} state 注入给组件的组状态。
 * @param {string} kicker 页眉小字。
 * @param {string} rowKicker 列表行标题。
 * @returns {string} 完整 HTML。
 */
function page(state, kicker, rowKicker) {
  // 直接调用组件时 hooks 游标必须归零：否则 useState 会越过注入值退回初始值，
  // 面板就卡在 loading 上（第二次调用 page() 时必然踩到）。
  hookIndex = 0
  hookValues = [state]
  const panelHtml = renderNode(Panel({ view: 'page' }))
  hookIndex = 0
  hookValues = [state]
  const summaryHtml = renderNode(Panel({ view: 'summary' }))
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<style>${fs.readFileSync(THEME_CSS, 'utf8')}</style>
<style>
  html, body { margin: 0; }
  body { background: var(--dsw-alias-bg-base); font-family: system-ui, "Segoe UI", "Microsoft YaHei", sans-serif; }
  input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .55; }
  .wrap { width: 1120px; padding: 26px 32px; }
  .kicker { font-size: 12px; letter-spacing: .14em; color: var(--dsw-alias-label-secondary); opacity: .7; text-transform: uppercase; margin-bottom: 10px; }
  .head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 14px; }
  .head .t { font-size: 17px; font-weight: 600; color: var(--dsw-alias-label-primary); }
  .head .d { font-size: 12.5px; color: var(--dsw-alias-label-secondary); margin-top: 3px; }
  .pill { margin-left: auto; font-size: 11.5px; color: var(--dsw-alias-state-success-primary);
          border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent);
          background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
          border-radius: 999px; padding: 3px 10px; white-space: nowrap; }
  .card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base); padding: 18px 20px; }
  .rowline { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1);
             padding: 12px 16px; display: flex; align-items: center; gap: 10px; margin-top: 10px; }
  .rowline .name { font-size: 13px; color: var(--dsw-alias-label-primary); }
  .rowline .btn { margin-left: auto; font-size: 12px; color: var(--dsw-alias-label-secondary);
                  border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; padding: 4px 11px; }
  .gap { height: 26px; }
</style>
<body data-ds-dark-theme>
<div class="wrap">
  <div class="kicker">${kicker}</div>
  <div class="head">
    <div>
      <div class="t">阿里云代金券监控</div>
      <div class="d">查询阿里云代金券的余额、状态与到期时间，以及账户可用额度。</div>
    </div>
    <span class="pill">已启用</span>
  </div>
  <div class="card">${panelHtml}</div>

  <div class="gap"></div>
  <div class="kicker">${rowKicker}</div>
  <div class="rowline">
    <span class="name">dsh-aliyun-voucher</span>
    ${summaryHtml}
    <span class="btn">配置</span>
  </div>
</div>
</body></html>`
}

const configured = page({ phase: 'ready', data: readyState }, '插件 · 阿里云代金券监控 · 已连接', '插件 · 列表里那一行（view = summary）')
const unconfigured = page(
  { phase: 'ready', data: { ok: true, configured: false } },
  '插件 · 阿里云代金券监控 · 首次打开（未配置 AccessKey）',
  '插件 · 列表里那一行（未配置时）',
)

fs.writeFileSync(new URL('panel-preview.html', OUT_DIR), configured, 'utf8')
fs.writeFileSync(new URL('panel-preview-setup.html', OUT_DIR), unconfigured, 'utf8')
console.log('已生成：docs/panel-preview.html、docs/panel-preview-setup.html')
const firstAccount = (readyState.accounts || [])[0]
console.log(firstAccount
  ? `汇总行示例：${readyState.accounts.length} 个账号，首个「${firstAccount.name}」可用 ${firstAccount.summary.availableCount} 张 / ¥${firstAccount.summary.availableBalance}`
  : '汇总行示例：当前没有配置账号')
