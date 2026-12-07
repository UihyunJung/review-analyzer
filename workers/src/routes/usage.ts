import type { Env } from '../index'
import { supabaseQuery, supabaseRpc } from '../lib/supabase'
import { extractIdentity } from '../lib/auth'
import { checkPremium } from '../lib/premium'
import { UUID_REGEX } from '../lib/validate'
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

    // 사용량은 쿠키 ID 기준, 쿠키가 없으면 installId 기준 (lib/usage-key.ts)
    const usageKey = resolveUsageKey(readUsageCookie(request.headers.get('Cookie')), installId)

    // 사용량 이관 (구매복원 시 이전 installId → 현재 installId).
    // 쿠키로 세는 중이면 재설치해도 키가 그대로라 이관이 필요 없고, 이관하면 쿠키 키의 행이 지워질 수 있어 건너뛴다.
    const migrateFrom = url.searchParams.get('migrate')
    if (
      usageKey.key === installId &&
      migrateFrom &&
      UUID_REGEX.test(migrateFrom) &&
      migrateFrom !== installId
    ) {
      try {
        await supabaseRpc(env, 'migrate_usage', {
          p_old_device_id: migrateFrom,
          p_new_device_id: installId
        })
      } catch {
        /* 이관 실패해도 조회는 계속 */
      }
    }

    // Pro 체크 — Vercel /api/status (1분 캐시, refresh=true 시 캐시 무시)
    const skipCache = url.searchParams.get('refresh') === 'true'
    const isPro = await checkPremium(installId, env, skipCache)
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
        // 진단용: 이번 요청을 쿠키로 식별했는지 installId로 식별했는지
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
