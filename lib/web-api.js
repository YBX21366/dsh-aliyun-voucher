/**
 * 插件面板的宿主侧接口：读多账号状态、增删账号。
 *
 * 面板本身不直接碰阿里云，也不直接碰文件：它只请求这里暴露的端点。
 * 所有路径都以 /dsh-aliyun-voucher/api/ 开头，避免与其他插件的路由撞车。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, resolve as resolvePath } from 'node:path'
import { queryAccountBalance, queryCashCoupons } from './bss.js'
import { DEFAULT_ACCOUNT, credentialFilePath, resolveAccounts } from './credentials.js'
import { compareVouchers, localTime, normalizeVoucher, summarize } from './report.js'

/** 接口前缀。 */
export const API_PREFIX = '/dsh-aliyun-voucher/api/'

/** 面板可写的凭据文件路径。 */
export function credentialsPath() {
  return credentialFilePath(homedir())
}

/**
 * 只露头尾，中间打码：面板要能确认“填的是哪把 key”，但不能把它念出来。
 * @param {string} accessKeyId AccessKey ID。
 * @returns {string} 打码后的提示串。
 */
function maskKey(accessKeyId) {
  if (accessKeyId.length <= 8) return '••••••'
  return `${accessKeyId.slice(0, 4)}••••${accessKeyId.slice(-4)}`
}

/**
 * 查一个账号的券与余额。单个账号失败不影响其他账号。
 * @param {object} settings 插件设置。
 * @param {{ name: string, credentials: object, source: string }} account 账号。
 * @returns {Promise<object>} 该账号的状态。
 */
async function readAccountState(settings, account) {
  const now = Date.now()
  const connection = {
    credentials: account.credentials,
    endpoint: settings.endpoint,
    signatureVersion: settings.signatureVersion,
  }

  let error = ''
  /** @type {object[]} */
  let vouchers = []
  try {
    const raw = await queryCashCoupons(connection)
    vouchers = raw.map((item) => normalizeVoucher(item, now))
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure)
  }

  let balance = null
  if (error === '') {
    try {
      const data = await queryAccountBalance(connection)
      balance = {
        available: String(data.AvailableAmount ?? ''),
        cash: String(data.AvailableCashAmount ?? ''),
        currency: String(data.Currency ?? 'CNY'),
      }
    } catch {
      // 余额权限是单列的，缺了不该让整个账号变红。
    }
  }

  return {
    name: account.name,
    source: account.source,
    keyHint: maskKey(account.credentials.accessKeyId),
    endpoint: settings.endpoint,
    withinDays: settings.warnDays,
    fetchedAt: localTime(new Date(now).toISOString(), settings.timeZone),
    summary: summarize(vouchers, settings.warnDays),
    vouchers: vouchers
      .map((voucher) => ({ ...voucher, expiryLocal: localTime(voucher.expiryTime, settings.timeZone) }))
      .sort(compareVouchers),
    balance,
    error,
  }
}

/**
 * 汇总所有账号的面板状态。
 * @param {object} settings 插件设置。
 * @returns {Promise<object>} 面板状态。
 */
export async function readState(settings) {
  const accounts = await resolveAccounts(settings)
  if (accounts.length === 0) {
    return { ok: true, configured: false, accounts: [], credentialFile: credentialsPath() }
  }
  const states = []
  for (const account of accounts) states.push(await readAccountState(settings, account))
  return { ok: true, configured: true, accounts: states, credentialFile: credentialsPath() }
}

/**
 * 读文件里的账号数组（把旧的单账号格式顺手升级）。
 * @param {string} path 文件路径。
 * @returns {Promise<Array<{ name: string, accessKeyId: string, accessKeySecret: string }>>} 账号数组。
 */
async function readStoredAccounts(path) {
  let parsed
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return []
  }
  if (parsed === null || typeof parsed !== 'object') return []
  if (Array.isArray(parsed.accounts)) {
    return parsed.accounts.filter((entry) => entry !== null && typeof entry === 'object')
  }
  // 旧格式：顶层一对密钥 → 迁移成「默认」账号
  if (typeof parsed.accessKeyId === 'string' && parsed.accessKeyId !== '') {
    return [{
      name: DEFAULT_ACCOUNT,
      accessKeyId: parsed.accessKeyId,
      accessKeySecret: typeof parsed.accessKeySecret === 'string' ? parsed.accessKeySecret : '',
    }]
  }
  return []
}

/**
 * 写入账号数组。
 * @param {string} path 文件路径。
 * @param {Array<object>} accounts 账号数组。
 * @returns {Promise<void>}
 */
async function writeStoredAccounts(path, accounts) {
  await mkdir(dirname(path), { recursive: true })
  const body = `${JSON.stringify({ accounts }, null, 2)}\n`
  await writeFile(path, body, { encoding: 'utf8', mode: 0o600 })
}

/**
 * 新增或更新一个账号（按名字判定同一个）。
 * @param {{ name?: unknown, accessKeyId?: unknown, accessKeySecret?: unknown }} input 表单内容。
 * @returns {Promise<{ ok: true, name: string, count: number }>} 写入结果。
 */
export async function saveAccount(input) {
  const accessKeyId = typeof input.accessKeyId === 'string' ? input.accessKeyId.trim() : ''
  const accessKeySecret = typeof input.accessKeySecret === 'string' ? input.accessKeySecret.trim() : ''
  if (accessKeyId === '') throw new Error('AccessKey ID 不能为空')
  if (accessKeySecret === '') throw new Error('AccessKey Secret 不能为空')
  const name = typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim() : DEFAULT_ACCOUNT

  const path = credentialsPath()
  const accounts = await readStoredAccounts(path)
  const index = accounts.findIndex((entry) => entry.name === name)
  const next = { name, accessKeyId, accessKeySecret }
  if (index >= 0) accounts[index] = next
  else accounts.push(next)

  await writeStoredAccounts(path, accounts)
  return { ok: true, name, count: accounts.length }
}

/**
 * 按名字移除一个账号。
 * @param {string} name 账号名。
 * @returns {Promise<{ ok: true, removed: boolean, count: number }>} 结果。
 */
export async function removeAccount(name) {
  const path = credentialsPath()
  const accounts = await readStoredAccounts(path)
  const next = accounts.filter((entry) => entry.name !== name)
  await writeStoredAccounts(path, next)
  return { ok: true, removed: next.length !== accounts.length, count: next.length }
}

/**
 * 清空全部账号（退出所有账号）。
 * @returns {Promise<{ ok: true, cleared: boolean, path: string }>} 结果。
 */
export async function clearCredentials() {
  const path = credentialsPath()
  await writeStoredAccounts(path, [])
  return { ok: true, cleared: true, path }
}

/**
 * 判断某个账号是否由本插件管（在自己写的文件里）。外部来源没法从这里删。
 * @param {object} settings 插件设置。
 * @param {string} name 账号名。
 * @returns {Promise<boolean>} 是否可删。
 */
export async function accountIsManaged(settings, name) {
  const accounts = await resolveAccounts(settings)
  const account = accounts.find((entry) => entry.name === name)
  if (account === undefined) return false
  return resolvePath(account.source) === resolvePath(credentialsPath())
}

/**
 * 读请求体（有上限）。
 * @param {any} request Node 请求对象。
 * @returns {Promise<string>} 请求体。
 */
function readBody(request) {
  return new Promise((resolve) => {
    if (typeof request.on !== 'function') {
      resolve('')
      return
    }
    let text = ''
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    request.on('data', (chunk) => {
      text += String(chunk)
      if (text.length > 64_000) finish(text.slice(0, 64_000))
    })
    request.on('end', () => finish(text))
    request.on('error', () => finish(text))
  })
}

/** @param {any} response @param {number} status @param {object} body */
function sendJson(response, status, body) {
  const text = JSON.stringify(body)
  if (typeof response.writeHead === 'function') {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    })
  }
  if (typeof response.end === 'function') response.end(text)
}

/**
 * 把端点挂到宿主的 webServer 上。
 * @param {any} ctx 插件上下文。
 * @param {object} settings 插件设置。
 */
export function registerWebApi(ctx, settings) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['webServer'], (scope) => {
    const server = scope.get('webServer')
    if (server === undefined || server === null || typeof server.register !== 'function') return

    server.register({
      kind: 'exact',
      path: `${API_PREFIX}state`,
      handler: async (_request, response) => {
        try {
          sendJson(response, 200, await readState(settings))
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          sendJson(response, 500, { ok: false, error: message })
        }
      },
    })

    server.register({
      kind: 'exact',
      path: `${API_PREFIX}accounts`,
      handler: async (request, response) => {
        const method = String(request?.method ?? 'GET').toUpperCase()
        try {
          if (method === 'POST') {
            const parsed = JSON.parse((await readBody(request)) || '{}')
            sendJson(response, 200, await saveAccount(parsed ?? {}))
            return
          }
          if (method === 'DELETE') {
            const parsed = JSON.parse((await readBody(request)) || '{}')
            const name = typeof parsed?.name === 'string' ? parsed.name : ''
            if (name === '') {
              sendJson(response, 400, { ok: false, error: '缺少账号名' })
              return
            }
            if (!(await accountIsManaged(settings, name))) {
              sendJson(response, 409, {
                ok: false,
                error: `账号「${name}」不是面板保存的，去它自己的来源里删（环境变量 / aliyun CLI / 插件设置）。`,
              })
              return
            }
            sendJson(response, 200, await removeAccount(name))
            return
          }
          sendJson(response, 405, { ok: false, error: '只接受 POST / DELETE' })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          sendJson(response, 400, { ok: false, error: message })
        }
      },
    })

    server.register({
      kind: 'exact',
      path: `${API_PREFIX}logout`,
      handler: async (request, response) => {
        try {
          if (String(request?.method ?? 'GET').toUpperCase() !== 'POST') {
            sendJson(response, 405, { ok: false, error: '只接受 POST' })
            return
          }
          sendJson(response, 200, await clearCredentials())
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          sendJson(response, 500, { ok: false, error: message })
        }
      },
    })
  })
}
