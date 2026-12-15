import type { Env } from '../index'
import { isAccountUsageKey } from './validate'

/**
 * Vercel /api/status 호출로 Pro 여부와 계정 연결을 확인. Pro인 결과만 인메모리 1분 캐시
 * (무료 사용자는 요청마다 백엔드를 조회한다 — 트래픽이 작아 부담 없음).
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
    // Pro라는 결과만 기억한다. "무료"를 기억하면 로그인·결제 직후 1분 동안 무료로 처리된다
    // (2026-12-16: 로그인 직후 팝업이 Pro 배지에 사용량 0/3을 보여 줌). 무료→Pro는 즉시,
    // Pro→무료(로그아웃·만료)는 최대 1분 늦게 반영된다.
    if (value.isPro) cache.set(installId, { value, expiresAt: Date.now() + 60 * 1000 })
    else cache.delete(installId)
    return value
  } catch {
    return NONE
  }
}
