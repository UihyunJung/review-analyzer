import { describe, it, expect } from 'vitest'
import {
  readUsageCookie,
  buildUsageCookie,
  resolveUsageKey,
  ipUsageKey,
  resolveIpUsageKey
} from '../src/lib/usage-key'
import { UUID_REGEX } from '../src/lib/validate'

const ID_A = '11111111-2222-4333-8444-555555555555'
const ID_B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

describe('readUsageCookie', () => {
  it('returns null when there is no usable cookie', () => {
    expect(readUsageCookie(null)).toBeNull()
    expect(readUsageCookie('')).toBeNull()
    expect(readUsageCookie('other=1; theme=dark')).toBeNull()
  })

  it('reads the id, also among other cookies', () => {
    expect(readUsageCookie(`pra_uid=${ID_A}`)).toBe(ID_A)
    expect(readUsageCookie(`theme=dark; pra_uid=${ID_A}; other=1`)).toBe(ID_A)
  })

  it('normalizes case so the key matches the stored row', () => {
    expect(readUsageCookie(`pra_uid=${ID_B.toUpperCase()}`)).toBe(ID_B)
  })

  it('rejects values that are not a UUID', () => {
    expect(readUsageCookie('pra_uid=hello')).toBeNull()
    expect(readUsageCookie(`pra_uid=${ID_A}x`)).toBeNull()
    expect(readUsageCookie('pra_uid=')).toBeNull()
  })

  it('does not match a cookie whose name merely ends with the same text', () => {
    expect(readUsageCookie(`xpra_uid=${ID_A}`)).toBeNull()
  })
})

describe('resolveUsageKey', () => {
  it('prefers the cookie id over the install id', () => {
    expect(resolveUsageKey(ID_A, ID_B)).toEqual({ key: ID_A, source: 'cookie' })
  })

  it('falls back to the install id', () => {
    expect(resolveUsageKey(null, ID_B)).toEqual({ key: ID_B, source: 'install' })
  })
})

describe('buildUsageCookie', () => {
  it('sets the attributes needed for a cross-site extension request', () => {
    const cookie = buildUsageCookie(ID_A)
    expect(cookie.startsWith(`pra_uid=${ID_A};`)).toBe(true)
    expect(cookie).toContain('Max-Age=34560000')
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=None')
  })

  it('round-trips through readUsageCookie', () => {
    expect(readUsageCookie(buildUsageCookie(ID_A).split(';')[0])).toBe(ID_A)
  })
})

describe('ipUsageKey', () => {
  it('produces a UUID-shaped key marked with version 8', async () => {
    const key = await ipUsageKey('203.0.113.7', '2026-12-07', 'secret')
    expect(UUID_REGEX.test(key)).toBe(true)
    expect(key[14]).toBe('8')
    expect(key).not.toContain('203')
  })

  it('is stable for the same input', async () => {
    const a = await ipUsageKey('203.0.113.7', '2026-12-07', 'secret')
    const b = await ipUsageKey('203.0.113.7', '2026-12-07', 'secret')
    expect(a).toBe(b)
  })

  it('changes with the IP, the date and the secret', async () => {
    const base = await ipUsageKey('203.0.113.7', '2026-12-07', 'secret')
    expect(await ipUsageKey('203.0.113.8', '2026-12-07', 'secret')).not.toBe(base)
    expect(await ipUsageKey('203.0.113.7', '2026-12-08', 'secret')).not.toBe(base)
    expect(await ipUsageKey('203.0.113.7', '2026-12-07', 'other')).not.toBe(base)
  })
})

describe('resolveIpUsageKey', () => {
  it('returns null when the cap cannot be applied', async () => {
    expect(await resolveIpUsageKey(null, '2026-12-07', 'secret')).toBeNull()
    expect(await resolveIpUsageKey('unknown', '2026-12-07', 'secret')).toBeNull()
    expect(await resolveIpUsageKey('203.0.113.7', '2026-12-07', undefined)).toBeNull()
    expect(await resolveIpUsageKey('203.0.113.7', '2026-12-07', '')).toBeNull()
  })

  it('returns the key otherwise', async () => {
    expect(await resolveIpUsageKey('203.0.113.7', '2026-12-07', 'secret')).toBe(
      await ipUsageKey('203.0.113.7', '2026-12-07', 'secret')
    )
  })
})
