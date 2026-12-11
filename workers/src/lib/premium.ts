import type { Env } from '../index'
import { isAccountUsageKey } from './validate'

/**
 * Vercel /api/status 호출로 Pro 여부와 계정 연결을 확인. 인메모리 1분 캐시.
 * 결제 직후 Pro 반영 지연을 최소화하기 위해 5분 → 1분으로 축소.
 *
 * accountKey: Google 계정으로 로그인한 설치면 백엔드가 내려 주는 계정 단위 키(UUID 모양, 버전 자리 9).
 * 사용량(Pro일 때)과 히스토리를 계정 단위로 묶는 데 쓴다 (lib/usage-key.ts). 로그인하지 않았으면 null.
 */
export interface Entitlement {
  isPro: boolean
  accountKey: string | null
}

const NONE: Entitlement = { isPro: false, accountKey: null }

const cache = new Map<string, { value: Entitlement; expiresAt: number }>()

export async function checkPremium(
  installId: string,
  env: Env,
  skipCache = false
): Promise<Entitlement> {
  if (!installId) return NONE

  if (!skipCache) {
    const cached = cache.get(installId)
    if (cached && Date.now() < cached.expiresAt) return cached.value
  }

  // 1000개 이상이면 정리
  if (cache.size > 1000) {
    const now = Date.now()
    for (const [key, val] of cache) {
      if (now > val.expiresAt) cache.delete(key)
    }
  }

  try {
    const res = await fetch(`${env.PADDLE_BACKEND_URL}/api/status?id=${installId}`)
    if (!res.ok) return NONE

    const { premium, usageKey } = (await res.json()) as { premium: boolean; usageKey?: unknown }
    const value: Entitlement = {
      isPro: premium === true,
      // 형식이 다르면 계정 연결이 없는 것으로 본다
      accountKey: isAccountUsageKey(usageKey) ? usageKey.toLowerCase() : null
    }
    cache.set(installId, { value, expiresAt: Date.now() + 60 * 1000 })
    return value
  } catch {
    return NONE
  }
}
