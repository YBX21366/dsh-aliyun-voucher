/**
 * 阿里云代金券监控 —— DSH 宿主侧插件。
 *
 * 把一个只读工具 `aliyun_voucher` 交给模型，用来查代金券余额/到期时间与账户额度。
 * 支持多账号：凭据文件里存一组带名字的账号，工具可指定查哪一个，不指定就查全部。
 * 密钥只落在 `~/.dsh/aliyun-voucher.json`，不进 profile 配置。
 */
import { BssError, DEFAULT_ENDPOINT, queryAccountBalance, queryCashCoupons } from './lib/bss.js'
import { CREDENTIAL_HINT, resolveAccounts } from './lib/credentials.js'
import { formatBalance, formatVouchers, localTime, normalizeVoucher, summarize } from './lib/report.js'
import { registerWebApi } from './lib/web-api.js'

export const name = 'aliyun-voucher'

/** 依赖的工具注册表。 */
export const inject = ['tools']

/** 默认到期预警窗口（天）。 */
const DEFAULT_WARN_DAYS = 30

/** 单个账号的输出结构。 */
const ACCOUNT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    name: { type: 'string', description: '账号名。' },
    source: { type: 'string', description: '这个账号的凭据来源。' },
    keyHint: { type: 'string', description: '打码后的 AccessKey。' },
    // 注意：DSH 的 schema 只支持单一 type，别写成 ['string','null']；
    // 所以这里始终是字符串，成功时为空串。
    error: { type: 'string', description: '该账号的查询错误；成功时为空字符串。' },
    summary: {
      type: 'object',
      additionalProperties: true,
      properties: {
        availableCount: { type: 'number', description: '状态可用的券数量。' },
        expiringCount: { type: 'number', description: '预警窗口内到期的券数量。' },
        availableBalance: { type: 'number', description: '可用券剩余金额合计。' },
        withinDays: { type: 'number', description: '本次使用的到期预警窗口（天）。' },
      },
    },
    vouchers: {
      type: 'array',
      description: '代金券列表（已按参数过滤）。',
      items: {
        type: 'object',
        additionalProperties: true,
        properties: {
          id: { type: 'string' },
          no: { type: 'string' },
          status: { type: 'string' },
          statusLabel: { type: 'string' },
          faceValue: { type: 'number' },
          balance: { type: 'number' },
          effectiveTime: { type: 'string' },
          expiryTime: { type: 'string' },
          expiryLocal: { type: 'string' },
          daysLeft: { type: 'number', description: '距到期天数；负数表示已过期。' },
          applicableProducts: { type: 'string' },
          applicableScenarios: { type: 'string' },
          description: { type: 'string' },
        },
      },
    },
    balance: {
      type: 'object',
      additionalProperties: true,
      description: '账户额度明细；未查或不可读时为空对象。',
      properties: {
        AvailableAmount: { type: 'string' },
        AvailableCashAmount: { type: 'string' },
        CreditAmount: { type: 'string' },
        Currency: { type: 'string' },
      },
    },
  },
}

/** 工具输出结构：字段只做说明，不封锁未来新增（additionalProperties）。 */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    ok: { type: 'boolean', description: '这次查询是否成功。' },
    action: { type: 'string', description: '本次执行的动作：vouchers / balance / check / accounts。' },
    endpoint: { type: 'string', description: '实际调用的服务地址。' },
    fetchedAt: { type: 'string', description: '查询时刻（本地时间）。' },
    message: { type: 'string', description: '一句话结论。' },
    accounts: { type: 'array', description: '每个账号一段结果。', items: ACCOUNT_SCHEMA },
  },
}

/**
 * 读插件配置并补默认值。
 * @param {Record<string, any>} config 插件行配置。
 * @returns {object} 归一化后的设置。
 */
function readSettings(config) {
  const warnDays = Number(config.warnDays)
  const signatureVersion = config.signatureVersion
  return {
    endpoint: typeof config.endpoint === 'string' && config.endpoint.length > 0 ? config.endpoint : DEFAULT_ENDPOINT,
    warnDays: Number.isFinite(warnDays) && warnDays >= 0 ? Math.trunc(warnDays) : DEFAULT_WARN_DAYS,
    timeZone: typeof config.timeZone === 'string' && config.timeZone.length > 0 ? config.timeZone : undefined,
    signatureVersion: signatureVersion === 'v3' || signatureVersion === 'v2' ? signatureVersion : 'auto',
    accessKeyId: typeof config.accessKeyId === 'string' ? config.accessKeyId : undefined,
    accessKeySecret: typeof config.accessKeySecret === 'string' ? config.accessKeySecret : undefined,
    securityToken: typeof config.securityToken === 'string' ? config.securityToken : undefined,
  }
}

/**
 * 给接口错误补一句人话提示（权限/站点不匹配是最常见的两类失败）。
 * @param {unknown} error 原始错误。
 * @returns {Error} 面向用户的错误。
 */
function explain(error) {
  if (error instanceof BssError) {
    const hints = []
    if (error.code === 'NotAuthorized' || error.code === 'NoPermission') {
      hints.push('这个 AccessKey 没有读卡券的权限，两种可能：')
      hints.push('1) RAM 用户：在 RAM 控制台给它挂 AliyunBSSReadOnlyAccess（只读）；')
      hints.push('2) 主账号 AK 也报这个：通常是费用中心未开通，或账号属于国际站（business.aliyuncs.com 不适用）。')
    }
    if (error.code === 'NotApplicable') {
      hints.push('接口对该调用方不可用：常见于国际站账号或子账号归属不一致，可尝试把 endpoint 换成对应站点地址。')
    }
    if (error.code === 'InvalidAccessKeyId.NotFound' || error.code === 'SignatureDoesNotMatch') {
      hints.push('AccessKey 无效或密钥不匹配：确认 ID 与 Secret 是同一对、且没有多余空格。')
    }
    if (error.code === 'AuthSiteFail') {
      hints.push('账号与站点不匹配：检查 endpoint 是否该用 business.aliyuncs.com。')
    }
    return new Error(hints.length > 0 ? `${error.message}\n${hints.join('\n')}` : error.message)
  }
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * 查一个账号。
 * @param {object} settings 设置。
 * @param {object} account 账号。
 * @param {'vouchers'|'balance'|'check'} action 动作。
 * @param {number} withinDays 过滤窗口（0 表示不过滤）。
 * @param {boolean} includeAll 是否连过期券一起返回。
 * @param {AbortSignal} signal 取消信号。
 * @returns {Promise<object>} 账号结果。
 */
async function queryAccount(settings, account, action, withinDays, includeAll, signal) {
  const connection = {
    credentials: account.credentials,
    endpoint: settings.endpoint,
    signatureVersion: settings.signatureVersion,
    signal,
  }
  const now = Date.now()
  const base = {
    name: account.name,
    source: account.source,
    keyHint: account.credentials.accessKeyId.length > 8
      ? `${account.credentials.accessKeyId.slice(0, 4)}••••${account.credentials.accessKeyId.slice(-4)}`
      : '••••••',
    error: '',
    summary: { availableCount: 0, expiringCount: 0, availableBalance: 0, withinDays },
    vouchers: [],
    balance: {},
    fetchedAt: localTime(new Date(now).toISOString(), settings.timeZone),
  }

  try {
    if (action === 'balance') {
      const data = await queryAccountBalance(connection)
      return {
        ...base,
        balance: {
          AvailableAmount: String(data.AvailableAmount ?? '0.00'),
          AvailableCashAmount: String(data.AvailableCashAmount ?? '0.00'),
          CreditAmount: String(data.CreditAmount ?? '0.00'),
          Currency: String(data.Currency ?? 'CNY'),
        },
      }
    }

    const raw = await queryCashCoupons(connection)
    const all = raw.map((item) => normalizeVoucher(item, now))
    const summary = summarize(all, withinDays)

    // 预警窗口可能把所有券都滤掉，届时要用「最近一张还有多久」来解释，
    // 所以这个数必须在过滤前、基于完整列表算。
    const usableAll = all.filter((voucher) => voucher.status === 'Available' && voucher.daysLeft >= 0)
    const nearestDays = usableAll.length > 0
      ? usableAll.reduce((min, voucher) => Math.min(min, voucher.daysLeft), Number.POSITIVE_INFINITY)
      : undefined

    if (action === 'check') {
      return { ...base, summary, message: `读到 ${all.length} 张券` }
    }

    let vouchers = all
    if (includeAll !== true) vouchers = vouchers.filter((voucher) => voucher.status === 'Available')
    if (withinDays > 0) vouchers = vouchers.filter((voucher) => voucher.daysLeft >= 0 && voucher.daysLeft <= withinDays)

    return {
      ...base,
      summary,
      vouchers,
      ...(nearestDays === undefined ? {} : { nearestDays }),
    }
  } catch (error) {
    return { ...base, error: explain(error).message, balance: {} }
  }
}

/**
 * 插件入口。
 * @param {import('@deepseek-ai/cordis').Context} ctx 插件上下文。
 * @param {Record<string, any>} [config] 插件行配置。
 */
export function apply(ctx, config = {}) {
  const settings = readSettings(config)

  // 浏览器端面板的数据通道；宿主没组合 webServer 时自动跳过，工具照常可用。
  registerWebApi(ctx, settings)

  ctx.tools.register({
    name: 'aliyun_voucher',
    description: '查询阿里云代金券（卡券）与账户余额，支持多个阿里云账号。vouchers 返回代金券的余额、状态、到期时间与剩余天数，可按到期天数过滤；balance 返回账户可用额度；check 只验证凭据是否可用；accounts 只列出已配置的账号。只读，不会产生费用。用 account 参数指定账号名，不传则查全部账号。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['vouchers', 'balance', 'check', 'accounts'],
          description: 'vouchers：查代金券（默认）；balance：查账户余额；check：只验证 AccessKey 是否可用；accounts：只列账号。',
        },
        account: {
          type: 'string',
          description: '只查这个账号（按账号名）。不传则查全部已配置账号。',
        },
        withinDays: {
          type: 'number',
          description: 'vouchers 用：只返回这么多天内到期的可用券；0 表示不按到期时间过滤。缺省用插件设置里的预警天数。',
        },
        includeAll: {
          type: 'boolean',
          description: 'vouchers 用：true 时连同已过期、已作废的券一起返回，默认只看可用的。',
        },
        endpoint: {
          type: 'string',
          description: '覆盖服务接入地址，缺省 business.aliyuncs.com。',
        },
      },
      required: [],
    },
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const typed = /** @type {any} */ (value)
        const lines = []
        if (typed.action === 'accounts') {
          lines.push(`已配置 ${typed.accounts.length} 个阿里云账号：`)
          for (const account of typed.accounts) lines.push(`- ${account.name}（${account.source}）`)
          return [{ type: 'text', text: lines.join('\n') }]
        }

        const multiple = typed.accounts.length > 1
        for (const account of typed.accounts) {
          const head = multiple ? `【${account.name}】` : ''
          if (account.error) {
            lines.push(`${head}查询失败：${account.error}`)
            lines.push('')
            continue
          }
          if (typed.action === 'balance') {
            lines.push(...formatBalance({
              Currency: account.balance?.Currency ?? 'CNY',
              AvailableAmount: account.balance?.AvailableAmount ?? '0.00',
              AvailableCashAmount: account.balance?.AvailableCashAmount ?? '0.00',
              CreditAmount: account.balance?.CreditAmount ?? '0.00',
            }, { source: account.source, fetchedAt: account.fetchedAt }))
          } else if (typed.action === 'check') {
            lines.push(`${head}凭据可用 · ${account.source} · ${account.message ?? ''}`)
          } else {
            lines.push(...formatVouchers(account.vouchers ?? [], {
              summary: account.summary,
              source: account.source,
              timeZone: typed.timeZone,
              fetchedAt: account.fetchedAt,
              title: multiple ? `阿里云代金券 · ${account.name}` : undefined,
              // 被预警窗口过滤空时，用「最近一张还有多久」解释，别只说“没有”。
              ...(typeof account.nearestDays === 'number' ? { nearestDays: account.nearestDays } : {}),
            }))
          }
          if (multiple) lines.push('')
        }
        if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(rawArgs, exec) {
      const args = rawArgs ?? {}
      const action = args.action === 'balance' || args.action === 'check' || args.action === 'accounts'
        ? args.action
        : 'vouchers'
      const endpointOverride = typeof args.endpoint === 'string' && args.endpoint.length > 0
        ? { endpoint: args.endpoint }
        : {}
      const activeSettings = { ...settings, ...endpointOverride }

      const accounts = await resolveAccounts(settings)
      if (accounts.length === 0) throw new Error(CREDENTIAL_HINT)

      const fetchedAt = localTime(new Date().toISOString(), settings.timeZone)

      if (action === 'accounts') {
        return {
          ok: true,
          action,
          endpoint: activeSettings.endpoint,
          fetchedAt,
          message: `已配置 ${accounts.length} 个账号`,
          accounts: accounts.map((account) => ({
            name: account.name,
            source: account.source,
            keyHint: '',
            error: '',
            summary: { availableCount: 0, expiringCount: 0, availableBalance: 0, withinDays: settings.warnDays },
            vouchers: [],
            balance: {},
          })),
        }
      }

      const wanted = typeof args.account === 'string' && args.account.trim() !== '' ? args.account.trim() : undefined
      const selected = wanted === undefined ? accounts : accounts.filter((account) => account.name === wanted)
      if (selected.length === 0) {
        throw new Error(`没有名为「${wanted}」的账号。已配置：${accounts.map((account) => account.name).join('、')}`)
      }

      const withinDays = Number.isFinite(Number(args.withinDays))
        ? Math.max(0, Math.trunc(Number(args.withinDays)))
        : settings.warnDays

      const results = []
      for (const account of selected) {
        results.push(await queryAccount(activeSettings, account, action, withinDays, args.includeAll, exec.signal))
      }

      const failures = results.filter((result) => result.error !== '').length
      const usable = results.reduce((sum, result) => sum + (result.summary?.availableCount ?? 0), 0)
      const message = failures === results.length
        ? `全部 ${results.length} 个账号都查询失败`
        : `共 ${results.length} 个账号，${failures} 个失败；可用代金券合计 ${usable} 张`

      return {
        ok: failures === 0,
        action,
        endpoint: activeSettings.endpoint,
        fetchedAt,
        ...(settings.timeZone === undefined ? {} : { timeZone: settings.timeZone }),
        message,
        accounts: results,
      }
    },
  })
}
