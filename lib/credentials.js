/**
 * 凭据解析：支持多账号。
 *
 * 一份文件存一组账号（`accounts` 数组），每个账号有名字；
 * 旧的单账号格式（顶层直接 accessKeyId/accessKeySecret）继续认，当作「默认」账号。
 *
 * 优先级：凭据文件（面板管理）→ 插件设置 → 环境变量 → aliyun CLI。
 * 文件排第一，因为面板是主要入口，写在别的层反而会把它遮住。
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 环境变量候选，按优先级排列。 */
const ENV_PAIRS = [
  ['ALIBABA_CLOUD_ACCESS_KEY_ID', 'ALIBABA_CLOUD_ACCESS_KEY_SECRET', 'ALIBABA_CLOUD_SECURITY_TOKEN'],
  ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET', 'ALIYUN_SECURITY_TOKEN'],
  ['DSH_ALIYUN_ACCESS_KEY_ID', 'DSH_ALIYUN_ACCESS_KEY_SECRET', 'DSH_ALIYUN_SECURITY_TOKEN'],
]

/** 没起名字的账号统一叫这个。 */
export const DEFAULT_ACCOUNT = '默认'

/**
 * 凭据文件的绝对路径。
 * @param {string} [home] 用户主目录。
 * @returns {string} 路径。
 */
export function credentialFilePath(home = homedir()) {
  return join(home, '.dsh', 'aliyun-voucher.json')
}

/**
 * 读取一个 JSON 文件，失败时返回 undefined（凭据探测不该因文件缺失而报错）。
 * @param {string} path 文件绝对路径。
 * @returns {Promise<any>} 解析结果或 undefined。
 */
async function readJsonIfPresent(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * 把一条原始记录整理成账号对象；字段不全就返回 undefined。
 * @param {any} entry 原始记录。
 * @param {string} source 来源说明。
 * @param {string} [fallbackName] 缺名字时用的名字。
 * @returns {{ name: string, credentials: { accessKeyId: string, accessKeySecret: string, securityToken?: string }, source: string } | undefined}
 */
function toAccount(entry, source, fallbackName = DEFAULT_ACCOUNT) {
  if (entry === null || typeof entry !== 'object') return undefined
  const accessKeyId = entry.accessKeyId
  const accessKeySecret = entry.accessKeySecret
  if (typeof accessKeyId !== 'string' || accessKeyId === '') return undefined
  if (typeof accessKeySecret !== 'string' || accessKeySecret === '') return undefined
  const token = entry.securityToken
  return {
    name: typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : fallbackName,
    credentials: {
      accessKeyId,
      accessKeySecret,
      ...(typeof token === 'string' && token.length > 0 ? { securityToken: token } : {}),
    },
    source,
  }
}

/**
 * 从 aliyun CLI 的 config.json 里挑一个 profile。
 * @param {any} config CLI 配置对象。
 * @returns {{ accessKeyId: string, accessKeySecret: string, securityToken?: string } | undefined} 凭据。
 */
function fromAliyunCliConfig(config) {
  if (config === undefined || config === null) return undefined
  const profiles = Array.isArray(config.profiles) ? config.profiles : []
  const current = typeof config.current === 'string' ? config.current : undefined
  const ordered = [...profiles].sort((a, b) => {
    const rank = (item) => (item?.name === current ? 0 : item?.name === 'default' ? 1 : 2)
    return rank(a) - rank(b)
  })
  for (const profile of ordered) {
    const id = profile?.access_key_id
    const secret = profile?.access_key_secret
    if (typeof id === 'string' && id.length > 0 && typeof secret === 'string' && secret.length > 0) {
      const token = profile.security_token
      return {
        accessKeyId: id,
        accessKeySecret: secret,
        ...(typeof token === 'string' && token.length > 0 ? { securityToken: token } : {}),
      }
    }
  }
  return undefined
}

/**
 * 解析出**全部**可用账号。
 * @param {{ accessKeyId?: string, accessKeySecret?: string, securityToken?: string }} config 插件配置中的凭据字段。
 * @param {Record<string, string | undefined>} [env] 环境变量表。
 * @param {string} [home] 用户主目录。
 * @returns {Promise<Array<{ name: string, credentials: object, source: string }>>} 账号列表，可能为空。
 */
export async function resolveAccounts(config = {}, env = process.env, home = homedir()) {
  // 1) 凭据文件：新格式 accounts[]，或旧的单账号格式
  const file = credentialFilePath(home)
  const stored = await readJsonIfPresent(file)
  if (stored !== undefined && stored !== null) {
    if (Array.isArray(stored.accounts)) {
      const list = stored.accounts
        .map((entry) => toAccount(entry, file))
        .filter((entry) => entry !== undefined)
      if (list.length > 0) return list
    } else {
      const single = toAccount(stored, file)
      if (single !== undefined) return [single]
    }
  }

  // 2) 插件设置里硬写的
  const configured = toAccount(config, '插件设置')
  if (configured !== undefined) return [configured]

  // 3) 环境变量
  for (const [idKey, secretKey, tokenKey] of ENV_PAIRS) {
    const single = toAccount({
      accessKeyId: env[idKey],
      accessKeySecret: env[secretKey],
      securityToken: env[tokenKey],
    }, `环境变量 ${idKey}`)
    if (single !== undefined) return [single]
  }

  // 4) aliyun CLI
  const cliFile = join(home, '.aliyun', 'config.json')
  const cli = fromAliyunCliConfig(await readJsonIfPresent(cliFile))
  if (cli !== undefined) return [{ name: DEFAULT_ACCOUNT, credentials: cli, source: cliFile }]

  return []
}

/**
 * 只要第一个账号（旧的单账号调用点用）。
 * @param {object} [config] 插件配置。
 * @param {Record<string, string | undefined>} [env] 环境变量表。
 * @param {string} [home] 用户主目录。
 * @returns {Promise<{ name: string, credentials: object, source: string } | undefined>} 第一个账号或 undefined。
 */
export async function resolveCredentials(config, env, home) {
  const accounts = await resolveAccounts(config, env, home)
  return accounts[0]
}

/** 未找到凭据时给用户看的配置指引。 */
export const CREDENTIAL_HINT = [
  '没有找到阿里云 AccessKey，先选一种方式配置：',
  '1) 面板：「插件」→「代金券」→ 填 AccessKey ID / Secret（支持多个账号）',
  '2) 环境变量：ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET（改完需重启 DSH）',
  '3) 文件：%USERPROFILE%\\.dsh\\aliyun-voucher.json，支持 {"accounts":[{"name":"主账号","accessKeyId":"...","accessKeySecret":"..."}]}',
  '4) 阿里云 CLI：aliyun configure 后自动读取 %USERPROFILE%\\.aliyun\\config.json',
  '',
  'RAM 权限最小集：bss:DescribeCoupons（查代金券）、bss:DescribeAcccount（查余额）。',
  '建议单独建一个只读 RAM 用户，不要用主账号 AccessKey。',
].join('\n')