/**
 * 阿里云 OpenAPI 签名：V3（ACS3-HMAC-SHA256）与 V2（RPC 风格 HMAC-SHA1）。
 *
 * 两个实现都只依赖 node:crypto，纯函数、无 I/O，方便离线自检。
 * V3 是第一优先（官方现行算法）；V2 保留作为老网关/自建网关的兜底。
 */
import { createHash, createHmac } from 'node:crypto'

/** V3 签名算法标识，写进 Authorization 头与 StringToSign 第一行。 */
export const V3_ALGORITHM = 'ACS3-HMAC-SHA256'

/**
 * 阿里云要求的 RFC3986 编码：encodeURIComponent 之后再修正三个特殊字符。
 * @param {unknown} value 待编码的值。
 * @returns {string} 编码结果。
 */
export function percentEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/\+/g, '%20')
    .replace(/\*/g, '%2A')
    .replace(/%7E/g, '~')
}

/**
 * 把参数编码成 application/x-www-form-urlencoded 请求体（按 key 升序，便于复现）。
 * @param {Record<string, unknown>} params 业务参数。
 * @returns {string} 请求体字符串；undefined/null 的参数会被跳过。
 */
export function encodeForm(params) {
  return Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join('&')
}

/** @param {string} input @returns {string} 小写十六进制 SHA-256。 */
function sha256Hex(input) {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

/** @param {Record<string, unknown>} headers @returns {Record<string, string>} 小写键 + trim 的值。 */
function normalizeHeaders(headers) {
  /** @type {Record<string, string>} */
  const out = {}
  for (const [name, value] of Object.entries(headers)) out[name.toLowerCase()] = String(value).trim()
  return out
}

/**
 * 按 V3 规范把一次请求换算成 Authorization 头。
 * @param {object} request 请求要素。
 * @param {string} request.accessKeyId AccessKey ID。
 * @param {string} request.accessKeySecret AccessKey Secret。
 * @param {Record<string, string>} request.headers 已含 host / x-acs-* 的头。
 * @param {string} [request.body] 请求体（空字符串表示无体）。
 * @param {string} [request.method] 大写 HTTP 方法，默认 POST。
 * @param {string} [request.uri] CanonicalURI，RPC 风格恒为 `/`。
 * @param {string} [request.query] CanonicalQueryString，参数放 body 时为空串。
 * @returns {{ headers: Record<string, string>, canonicalRequest: string, stringToSign: string, signature: string }}
 */
export function signV3(request) {
  const { accessKeyId, accessKeySecret } = request
  const body = request.body ?? ''
  const method = request.method ?? 'POST'
  const uri = request.uri ?? '/'
  const query = request.query ?? ''
  const headers = normalizeHeaders({ ...request.headers, 'x-acs-content-sha256': sha256Hex(body) })

  const names = Object.keys(headers).sort()
  const canonicalHeaders = names.map((name) => `${name}:${headers[name]}\n`).join('')
  const signedHeaders = names.join(';')
  const canonicalRequest = [method, uri, query, canonicalHeaders, signedHeaders, sha256Hex(body)].join('\n')
  const stringToSign = `${V3_ALGORITHM}\n${sha256Hex(canonicalRequest)}`
  const signature = createHmac('sha256', accessKeySecret).update(stringToSign, 'utf8').digest('hex')
  const authorization = `${V3_ALGORITHM} Credential=${accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`
  return { headers: { ...headers, authorization }, canonicalRequest, stringToSign, signature }
}

/**
 * 按 V2（RPC 风格）规范生成带 Signature 的完整 query string。
 * @param {object} request 请求要素。
 * @param {Record<string, unknown>} request.params 业务参数（不含公共参数）。
 * @param {string} request.accessKeyId AccessKey ID。
 * @param {string} request.accessKeySecret AccessKey Secret。
 * @param {string} request.timestamp ISO8601 UTC 时间。
 * @param {string} request.nonce 随机串。
 * @param {string} [request.method] HTTP 方法，默认 GET。
 * @param {string} [request.uri] 资源路径，默认 `/`。
 * @returns {{ query: string, stringToSign: string, signature: string }}
 */
export function signV2(request) {
  const { accessKeyId, accessKeySecret, timestamp, nonce } = request
  const method = request.method ?? 'GET'
  const uri = request.uri ?? '/'
  const all = {
    ...request.params,
    AccessKeyId: accessKeyId,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: nonce,
    SignatureVersion: '1.0',
    Timestamp: timestamp,
  }
  const canonicalQuery = Object.keys(all)
    .filter((key) => all[key] !== undefined && all[key] !== null)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(all[key])}`)
    .join('&')
  const stringToSign = `${method}&${percentEncode(uri)}&${percentEncode(canonicalQuery)}`
  const signature = createHmac('sha1', `${accessKeySecret}&`).update(stringToSign, 'utf8').digest('base64')
  return { query: `${canonicalQuery}&Signature=${percentEncode(signature)}`, stringToSign, signature }
}