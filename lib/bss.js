/**
 * BSS OpenAPI（费用与成本）调用客户端：代金券查询与账户余额。
 *
 * 只做三件事：拼参数、签名、把非 2xx 的 XML/JSON 错误翻译成一句人话。
 * 所有网络出口都走注入的 fetch，便于离线自检时替换成 mock。
 */
import { encodeForm, signV2, signV3 } from './sign.js'

/** BSS OpenAPI 版本号。 */
export const BSS_VERSION = '2017-12-14'

/** 默认服务接入地址（费用与成本）。 */
export const DEFAULT_ENDPOINT = 'business.aliyuncs.com'

/** 调用失败时抛出的错误，带阿里云错误码与 RequestId。 */
export class BssError extends Error {
  /**
   * @param {string} message 面向人的说明。
   * @param {{ code?: string, requestId?: string, httpStatus?: number }} [detail] 结构化细节。
   */
  constructor(message, detail = {}) {
    super(message)
    this.name = 'BssError'
    this.code = detail.code
    this.requestId = detail.requestId
    this.httpStatus = detail.httpStatus
  }
}

/** @param {string} timestamp @returns {string} ISO8601 秒级 UTC，形如 2026-01-01T00:00:00Z。 */
export function isoSeconds(timestamp) {
  return new Date(timestamp).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/**
 * 从错误响应体里抠出 Code / Message / RequestId（XML 与 JSON 都兼容）。
 * @param {string} text 响应文本。
 * @returns {{ code?: string, message?: string, requestId?: string }} 解析结果。
 */
export function parseErrorBody(text) {
  const pick = (tag) => {
    const xml = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)
    if (xml) return xml[1].trim()
    return undefined
  }
  try {
    const json = JSON.parse(text)
    if (json && typeof json === 'object') {
      return {
        code: typeof json.Code === 'string' ? json.Code : undefined,
        message: typeof json.Message === 'string' ? json.Message : undefined,
        requestId: typeof json.RequestId === 'string' ? json.RequestId : undefined,
      }
    }
  } catch {
    // 不是 JSON，退回 XML 抠标签。
  }
  return { code: pick('Code'), message: pick('Message'), requestId: pick('RequestId') }
}

/**
 * 一次已签名的 HTTP 调用。
 * @param {object} request 调用要素。
 * @param {string} request.action 接口名。
 * @param {Record<string, unknown>} [request.params] 业务参数。
 * @param {{ accessKeyId: string, accessKeySecret: string }} request.credentials 凭据。
 * @param {string} [request.endpoint] 接入地址。
 * @param {'auto'|'v3'|'v2'} [request.signatureVersion] 签名版本，默认 auto（先 V3，签名类错误再退回 V2）。
 * @param {typeof fetch} [request.fetchImpl] fetch 实现。
 * @param {AbortSignal} [request.signal] 取消信号。
 * @returns {Promise<Record<string, any>>} 解析后的 JSON 响应体。
 */
export async function callBss(request) {
  const endpoint = request.endpoint ?? DEFAULT_ENDPOINT
  const params = request.params ?? {}
  const fetchImpl = request.fetchImpl ?? globalThis.fetch
  const version = request.signatureVersion ?? 'auto'
  if (version === 'v3') return sendV3(request, endpoint, params, fetchImpl)
  if (version === 'v2') return sendV2(request, endpoint, params, fetchImpl)

  try {
    return await sendV3(request, endpoint, params, fetchImpl)
  } catch (error) {
    if (!(error instanceof BssError) || !isSignatureError(error.code)) throw error
    return sendV2(request, endpoint, params, fetchImpl)
  }
}

/** @param {string|undefined} code @returns {boolean} 是否属于“签名机制不被接受”。 */
function isSignatureError(code) {
  if (code === undefined) return false
  return /SignatureDoesNotMatch|InvalidSignature|IncompleteSignature|MissingSignature|InvalidSignatureMethod|InvalidSignatureVersion|SignatureNonceUsed/i.test(code)
}

/** V3：POST，业务参数进 form body，Action/Version 进请求头。 */
async function sendV3(request, endpoint, params, fetchImpl) {
  const timestamp = isoSeconds(request.now ?? Date.now())
  const nonce = randomNonce()
  const body = encodeForm(params)
  const signed = signV3({
    accessKeyId: request.credentials.accessKeyId,
    accessKeySecret: request.credentials.accessKeySecret,
    headers: {
      host: endpoint,
      'x-acs-action': request.action,
      'x-acs-version': BSS_VERSION,
      'x-acs-date': timestamp,
      'x-acs-signature-nonce': nonce,
      ...(typeof request.credentials.securityToken === 'string' && request.credentials.securityToken.length > 0
        ? { 'x-acs-security-token': request.credentials.securityToken }
        : {}),
      ...(body.length > 0 ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body,
    method: 'POST',
  })
  const response = await fetchImpl(`https://${endpoint}/`, {
    method: 'POST',
    headers: signed.headers,
    body: body.length > 0 ? body : undefined,
    signal: request.signal,
  })
  return readResponse(response, 'V3')
}

/** V2：GET，所有参数（含公共参数）进 query。 */
async function sendV2(request, endpoint, params, fetchImpl) {
  const timestamp = isoSeconds(request.now ?? Date.now())
  const signed = signV2({
    params: {
      Action: request.action,
      Version: BSS_VERSION,
      ...params,
      ...(typeof request.credentials.securityToken === 'string' && request.credentials.securityToken.length > 0
        ? { SecurityToken: request.credentials.securityToken }
        : {}),
    },
    accessKeyId: request.credentials.accessKeyId,
    accessKeySecret: request.credentials.accessKeySecret,
    timestamp,
    nonce: randomNonce(),
    method: 'GET',
  })
  const response = await fetchImpl(`https://${endpoint}/?${signed.query}`, {
    method: 'GET',
    headers: { host: endpoint },
    signal: request.signal,
  })
  return readResponse(response, 'V2')
}

/**
 * 读取响应：2xx 但 Success=false 也算失败。
 * @param {Response} response fetch 响应。
 * @param {string} mode 签名版本，仅用于错误信息。
 * @returns {Promise<Record<string, any>>} JSON 响应体。
 */
async function readResponse(response, mode) {
  const text = await response.text()
  if (!response.ok) {
    const parsed = parseErrorBody(text)
    const code = parsed.code ?? `HTTP_${response.status}`
    throw new BssError(
      `阿里云接口调用失败（${mode}）：${code}${parsed.message ? ` - ${parsed.message}` : ''}`,
      { code, requestId: parsed.requestId, httpStatus: response.status },
    )
  }
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new BssError(`阿里云返回了非 JSON 内容（${mode}）：${text.slice(0, 200)}`, { httpStatus: response.status })
  }
  if (json && typeof json === 'object' && json.Success === false) {
    throw new BssError(
      `阿里云接口返回失败（${mode}）：${String(json.Code ?? 'Unknown')} - ${String(json.Message ?? '')}`,
      { code: typeof json.Code === 'string' ? json.Code : undefined, requestId: typeof json.RequestId === 'string' ? json.RequestId : undefined, httpStatus: response.status },
    )
  }
  return json
}

/** @returns {string} 32 位十六进制随机串，满足签名 nonce 唯一性。 */
function randomNonce() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 查询代金券列表。
 * @param {{ credentials: object, endpoint?: string, signatureVersion?: string, fetchImpl?: typeof fetch, signal?: AbortSignal, now?: number }} options 连接参数。
 * @returns {Promise<Array<Record<string, any>>>} CashCoupon 数组（原样字段）。
 */
export async function queryCashCoupons(options) {
  const json = await callBss({ ...options, action: 'QueryCashCoupons', params: {} })
  const list = json?.Data?.CashCoupon
  if (Array.isArray(list)) return list
  if (list !== undefined && list !== null) return [list]
  return []
}

/**
 * 查询账户余额。
 * @param {object} options 同 {@link queryCashCoupons}。
 * @returns {Promise<Record<string, any>>} Data 对象。
 */
export async function queryAccountBalance(options) {
  const json = await callBss({ ...options, action: 'QueryAccountBalance', params: {} })
  return json?.Data ?? {}
}