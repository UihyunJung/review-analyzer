import type { Env } from '../index'
import { supabaseQuery } from '../lib/supabase'
import { extractIdentity } from '../lib/auth'
import { checkPremium } from '../lib/premium'
import { readUsageCookie, resolveUsageKey, resolveIpUsageKey } from '../lib/usage-key'

const DEFAULT_FREE_IP_DAILY_LIMIT = 15

async function readCount(env: Env, key: string, dateKey: string): Promise<number> {
  const result = (await supabaseQuery(
    env,
    `usage?device_id=eq.${encodeURIComponent(key)}&date_key=eq.${dateKey}&select=count`,
    { headers: { Accept: 'application/json' } }
  )) as Array<{ count: number }>
  return result?.[0]?.count ?? 0
}

export async function handleUsage(
  request: Request,
  env: Env,
  jsonResponse: (data: unknown, status?: number) => Response,
  errorResponse: (message: string, status: number) => Response
): Promise<Response> {
  try {
    const identity = extractIdentity(request)
    const today = new Date().toISOString().split('T')[0]

    const url = new URL(request.url)
    const installId = identity.deviceId

    // Pro 체크 — Vercel /api/status (1분 캐시, refresh=true 시 캐시 무시)
    const skipCache = url.searchParams.get('refresh') === 'true'
    const entitlement = await checkPremium(installId, env, skipCache)
    const isPro = entitlement.isPro

    // 사용량 키: 로그인한 Pro는 계정, 그 외는 쿠키, 쿠키가 없으면 installId (lib/usage-key.ts).
    // 구매복원 때 사용량을 옮기던 migrate 파라미터는 v0.4.0에서 없앴다 — 계정 키는 재설치해도 그대로다.
    // 구버전 확장이 보내는 migrate 값은 무시한다.
    const usageKey = resolveUsageKey(
      readUsageCookie(request.headers.get('Cookie')),
      installId,
      entitlement
    )
    const limit = isPro ? parseInt(env.PRO_DAILY_LIMIT, 10) : parseInt(env.FREE_DAILY_LIMIT, 10)

    const count = await readCount(env, usageKey.key, today)
    let remaining = Math.max(0, limit - count)

    // 쿠키 없는 무료 요청은 IP 일일 상한도 적용되므로 남은 횟수에 반영한다 (analyze와 같은 조건)
    if (!isPro && usageKey.source === 'install') {
      try {
        const ipKey = await resolveIpUsageKey(
          request.headers.get('CF-Connecting-IP'),
          today,
          env.IP_HASH_SECRET
        )
        if (ipKey) {
          const ipLimit = parseInt(env.FREE_IP_DAILY_LIMIT ?? '', 10) || DEFAULT_FREE_IP_DAILY_LIMIT
          const ipCount = await readCount(env, ipKey, today)
          remaining = Math.min(remaining, Math.max(0, ipLimit - ipCount))
        }
      } catch {
        /* IP 상한 조회 실패해도 기기 기준 값으로 응답 */
      }
    }

    return jsonResponse({
      success: true,
      data: {
        count,
        limit,
        isPro,
        remaining,
        // 진단용: 이번 요청을 계정·쿠키·installId 중 무엇으로 식별했는지
        identifiedBy: usageKey.source
      }
    })
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('device_id') || err.message.includes('X-Device-ID'))
    ) {
      return errorResponse(err.message, 400)
    }
    const message = err instanceof Error ? err.message : 'Internal server error'
    return errorResponse(message, 500)
  }
}
