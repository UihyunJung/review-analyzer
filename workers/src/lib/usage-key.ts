// 사용량을 어떤 키로 셀지 정하는 순수 함수 (테스트 대상).
// - 쿠키(pra_uid)가 실려 오면 그 값으로 센다. 쿠키는 확장을 삭제해도 브라우저에 남으므로
//   재설치로 installId가 바뀌어도 사용량이 이어진다.
// - 쿠키 값은 "쿠키가 없던 첫 요청의 installId"다 (새 ID를 만들지 않아 기존 usage 행과 이어진다).
// - 쿠키가 없으면(서드파티 쿠키 차단, 시크릿 창, 구버전 확장) installId로 세고,
//   무료 사용자는 IP 키로 일일 상한을 추가로 건다.
// Pro 확인·결제·히스토리는 계속 installId 기준이다 — 여기서 다루지 않는다.

import { UUID_REGEX } from './validate'

export const USAGE_COOKIE_NAME = 'pra_uid'
// Chrome은 쿠키 수명을 400일로 제한한다. 응답마다 다시 내려 수명을 갱신한다.
const USAGE_COOKIE_MAX_AGE = 400 * 24 * 60 * 60

export interface UsageKey {
  key: string
  source: 'cookie' | 'install'
}

/** Cookie 헤더에서 사용량 식별자를 꺼낸다. 없거나 UUID 형식이 아니면 null. */
export function readUsageCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== USAGE_COOKIE_NAME) continue
    const value = part.slice(eq + 1).trim()
    return UUID_REGEX.test(value) ? value.toLowerCase() : null
  }
  return null
}

/** Set-Cookie 헤더 값. SameSite=None은 호스트 권한 없이 CORS로 호출되는 경우에도 실리게 하기 위함. */
export function buildUsageCookie(id: string): string {
  return `${USAGE_COOKIE_NAME}=${id}; Max-Age=${USAGE_COOKIE_MAX_AGE}; Path=/; Secure; HttpOnly; SameSite=None`
}

export function resolveUsageKey(cookieId: string | null, installId: string): UsageKey {
  return cookieId ? { key: cookieId, source: 'cookie' } : { key: installId, source: 'install' }
}

/**
 * IP 일일 상한용 키. IP 원문을 저장하지 않도록 HMAC으로 바꾸고, 날짜를 섞어 날이 바뀌면 다른 키가 된다.
 * usage.device_id의 UUID 형식 검사를 통과하도록 UUID 모양으로 만들며,
 * 기기 행과 구분할 수 있게 버전 자리를 8로 고정한다 (device_id like '________-____-8%').
 */
export async function ipUsageKey(ip: string, dateKey: string, secret: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(`${ip}|${dateKey}`))
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** IP 상한을 적용할 수 없으면(IP 모름, 시크릿 미설정) null — 호출부는 상한을 건너뛴다. */
export async function resolveIpUsageKey(
  ip: string | null,
  dateKey: string,
  secret: string | undefined
): Promise<string | null> {
  if (!ip || ip === 'unknown' || !secret) return null
  return ipUsageKey(ip, dateKey, secret)
}
