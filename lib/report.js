/**
 * 代金券的归一化与文本渲染：把接口字段整理成稳定的结构，再排成人能读的几行。
 * 纯函数，可以在离线自检里直接断言。
 */

/** 券状态中英对照。 */
const STATUS_LABELS = {
  Available: '可用',
  Expired: '已过期',
  Cancelled: '已作废',
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 把一张券的原始字段整理成稳定结构。
 * @param {Record<string, any>} raw 接口原始对象。
 * @param {number} now 当前时间戳（毫秒）。
 * @returns {object} 归一化后的券。
 */
export function normalizeVoucher(raw, now) {
  const status = typeof raw.Status === 'string' ? raw.Status : 'Unknown'
  const expiryTime = typeof raw.ExpiryTime === 'string' ? raw.ExpiryTime : undefined
  const expiryMs = expiryTime === undefined ? Number.NaN : Date.parse(expiryTime)
  const daysLeft = Number.isNaN(expiryMs) ? undefined : Math.ceil((expiryMs - now) / DAY_MS)
  return {
    id: String(raw.CashCouponId ?? ''),
    no: typeof raw.CashCouponNo === 'string' ? raw.CashCouponNo : '',
    status,
    statusLabel: STATUS_LABELS[status] ?? status,
    faceValue: toAmount(raw.NominalValue),
    balance: toAmount(raw.Balance),
    effectiveTime: typeof raw.EffectiveTime === 'string' ? raw.EffectiveTime : '',
    expiryTime: expiryTime ?? '',
    daysLeft: daysLeft ?? -1,
    applicableProducts: typeof raw.ApplicableProducts === 'string' ? raw.ApplicableProducts : '',
    applicableScenarios: typeof raw.ApplicableScenarios === 'string' ? raw.ApplicableScenarios : '',
    description: typeof raw.Description === 'string' ? raw.Description : '',
  }
}

/**
 * 金额字段是字符串，统一转成数字（无法解析时记 0）。
 * @param {unknown} value 原始金额。
 * @returns {number} 金额。
 */
function toAmount(value) {
  const parsed = Number.parseFloat(String(value ?? '0'))
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * 是否算“还没用完的可用券”。
 * @param {object} voucher 归一化后的券。
 * @returns {boolean} 状态可用且仍有余额。
 */
export function isUsable(voucher) {
  return voucher.status === 'Available'
}

/**
 * 汇总统计。
 * @param {object[]} vouchers 归一化后的券。
 * @param {number} withinDays 到期预警窗口（天）。
 * @returns {{ availableCount: number, expiringCount: number, availableBalance: number, withinDays: number }} 统计。
 */
export function summarize(vouchers, withinDays) {
  const usable = vouchers.filter(isUsable)
  return {
    availableCount: usable.length,
    expiringCount: usable.filter((voucher) => voucher.daysLeft >= 0 && voucher.daysLeft <= withinDays).length,
    availableBalance: round2(usable.reduce((sum, voucher) => sum + voucher.balance, 0)),
    withinDays,
  }
}

/** @param {number} value @returns {number} 保留两位小数。 */
function round2(value) {
  return Math.round(value * 100) / 100
}

/** @param {number} value @returns {string} 带千分位的金额。 */
export function money(value) {
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * 券的排序规则：还能用的排在最前面（按剩余天数升序，最急的在前），
 * 已过期/已作废的一律沉到后面。剩天数是负数，若直接升序排，
 * 过期的会跑到可用券之前 —— 所以先按「是否可用」分组。
 * @param {object} a 券。
 * @param {object} b 券。
 * @returns {number} 比较结果。
 */
export function compareVouchers(a, b) {
  const rank = (voucher) => (voucher.status === 'Available' && voucher.daysLeft >= 0 ? 0 : 1)
  const diff = rank(a) - rank(b)
  return diff !== 0 ? diff : a.daysLeft - b.daysLeft
}

/**
 * 截断过长的文本。适用范围字段可能是几百字的产品清单，
 * 直接铺进结果里会把真正要看的金额和到期时间淹掉。
 * @param {string} text 原文。
 * @param {number} limit 保留的最大字符数。
 * @returns {string} 截断后的文本。
 */
export function truncate(text, limit) {
  const value = String(text ?? '').trim()
  return value.length <= limit ? value : `${value.slice(0, limit)}…（共 ${value.length} 字）`
}

/**
 * 把券的到期时间排成本地时间字符串。
 * @param {string} iso ISO8601 UTC 时间。
 * @param {string} [timeZone] IANA 时区名，缺省用系统时区。
 * @returns {string} 本地时间，形如 2026-01-31 23:59。
 */
export function localTime(iso, timeZone) {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms))
  const get = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}

/**
 * 渲染代金券清单。
 * @param {object[]} vouchers 归一化后的券。
 * @param {{ summary: object, source: string, timeZone?: string, fetchedAt: string }} context 渲染上下文。
 * @returns {string[]} 行数组。
 */
export function formatVouchers(vouchers, context) {
  const { summary, source } = context
  const lines = []
  // 多账号时上层会传 title，把标题换成「账号名」，避免每个块都重复同一句话。
  const heading = context.title ?? '阿里云代金券'
  lines.push(`${heading} · ${context.fetchedAt} · 凭据来源：${source}`)
  if (vouchers.length === 0) {
    // 空列表有两种含义，别混成一句「没有代金券」吓人：
    // 真的没有券，还是「有券但都不在预警窗口内」。
    const total = summary?.availableCount ?? 0
    if (total > 0 && summary?.withinDays > 0) {
      const nearest = typeof context.nearestDays === 'number' && context.nearestDays >= 0
        ? `，最近一张还有 ${context.nearestDays} 天到期`
        : ''
      lines.push(`这个账号当前没有 ${summary.withinDays} 天内到期的券（可用 ${total} 张${nearest}）。`)
    } else {
      lines.push('这个账号下没有查到代金券。')
    }
    return lines
  }
  lines.push(`可用 ${summary.availableCount} 张，剩余合计 ¥${money(summary.availableBalance)}；${summary.withinDays} 天内到期 ${summary.expiringCount} 张`)
  lines.push('')
  const sorted = [...vouchers].sort(compareVouchers)
  for (const voucher of sorted) {
    const amount = voucher.faceValue === voucher.balance
      ? `¥${money(voucher.balance)}`
      : `¥${money(voucher.balance)}/¥${money(voucher.faceValue)}`
    const expiry = localTime(voucher.expiryTime, context.timeZone)
    const countdown = voucher.daysLeft >= 0 ? `剩 ${voucher.daysLeft} 天` : '已过期'
    const scope = voucher.applicableProducts || voucher.applicableScenarios
    lines.push(`- ${amount}  ${voucher.statusLabel}  到期 ${expiry}（${countdown}）  No.${voucher.no || voucher.id}`)
    if (scope) lines.push(`  适用范围：${truncate(scope, 36)}`)
  }
  return lines
}

/**
 * 渲染账户余额。
 * @param {Record<string, any>} data QueryAccountBalance 的 Data。
 * @param {{ source: string, fetchedAt: string }} context 渲染上下文。
 * @returns {string[]} 行数组。
 */
export function formatBalance(data, context) {
  const currency = typeof data.Currency === 'string' ? data.Currency : 'CNY'
  const lines = []
  lines.push(`阿里云账户余额 · ${context.fetchedAt} · 凭据来源：${context.source}`)
  lines.push(`可用额度：${currency} ${money(toAmount(data.AvailableAmount))}`)
  lines.push(`其中现金：${currency} ${money(toAmount(data.AvailableCashAmount))}`)
  const credit = toAmount(data.CreditAmount)
  if (credit > 0) lines.push(`信用额度：${currency} ${money(credit)}`)
  return lines
}
