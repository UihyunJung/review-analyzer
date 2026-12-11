export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// usage·analysis_history의 device_id에는 세 종류의 키가 들어간다. 버전 자리(15번째 글자)로 구분한다.
//   4 = 설치 ID·쿠키 ID (확장이 crypto.randomUUID로 만든 값)
//   8 = IP 일일 상한 키 (lib/usage-key.ts, 서버가 만든다)
//   9 = Google 계정 키 (결제 백엔드가 만든다, lib/premium.ts)
const VERSION_INDEX = 14

/** 서버가 만든 키(IP 키·계정 키)인지. 클라이언트가 이 값을 자기 ID로 보내는 것은 받지 않는다. */
export function isServerMadeKey(id: string): boolean {
  return id[VERSION_INDEX] === '8' || id[VERSION_INDEX] === '9'
}

/** 결제 백엔드가 내려 준 계정 단위 키인지 (UUID 모양, 버전 자리 9). */
export function isAccountUsageKey(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value) && value[VERSION_INDEX] === '9'
}

export function validateDeviceId(deviceId: string | null): string {
  if (!deviceId) throw new Error('X-Device-ID header required')
  if (!UUID_REGEX.test(deviceId)) throw new Error('Invalid device_id format')
  // 다른 사람의 계정 키·IP 키를 자기 ID인 것처럼 보내 그 카운트나 히스토리에 접근하는 것을 막는다
  if (isServerMadeKey(deviceId)) throw new Error('Invalid device_id format')
  return deviceId
}

export function validateRequestSize(contentLength: string | null, maxBytes: number): void {
  if (contentLength && parseInt(contentLength, 10) > maxBytes) {
    throw new SizeError(`Request too large (max ${maxBytes} bytes)`)
  }
}

export class SizeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SizeError'
  }
}

export class UsageExceededError extends Error {
  constructor() {
    super('Daily analysis limit reached')
    this.name = 'UsageExceededError'
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}
