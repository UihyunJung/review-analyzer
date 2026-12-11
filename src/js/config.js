export const API_BASE =
  import.meta.env.VITE_PADDLE_API_BASE || 'https://paddle-extensions-backend.vercel.app'
export const WORKERS_BASE =
  import.meta.env.VITE_WORKERS_BASE || 'https://place-review-api.uihyun-jung.workers.dev'

// 결제 백엔드가 여러 확장을 구분하는 이름 (lib/prices.js 의 APPS 키)
export const APP_ID = 'review_analyzer'

export const FREE_DAILY_LIMIT = 3
export const MAX_REVIEWS = 50
export const MAX_REVIEW_LENGTH = 500

// 안내 페이지(welcome.html)의 "예시 장소로 해보기" 버튼이 여는 장소 (타이베이 鼎泰豐 101店).
// 경로가 /maps/place/ 로 시작해야 분석 버튼이 바로 표시된다. 교체 시 브라우저에서 확인할 것.
export const SAMPLE_PLACE_URL =
  'https://www.google.com/maps/place/Din+Tai+Fung+101/@25.0333371,121.5646596,17z/data=!4m6!3m5!1s0x3442abb6e8257741:0x51d2055f43274319!8m2!3d25.0333371!4d121.5646596!16s%2Fg%2F11gzdz57n'

// 예시 장소의 placeId (SAMPLE_PLACE_URL의 !1s 뒤 값). 서버가 이 장소는 사용량을 차감하지 않는다
// (workers/src/routes/analyze.ts 의 USAGE_EXEMPT_PLACE_IDS 와 같은 값이어야 한다).
export const SAMPLE_PLACE_ID = '0x3442abb6e8257741:0x51d2055f43274319'

export const STORAGE_KEYS = {
  INSTALL_ID: 'pra_install_id',
  PREMIUM: 'pra_premium',
  PLAN_TYPE: 'pra_plan_type',
  EXPIRES_AT: 'pra_expires_at',
  SUB_STATUS: 'pra_sub_status',
  SYNC_FAILED: 'pra_sync_failed',
  // 로그인한 Google 계정의 이메일 (표시용). 로그인하지 않았으면 null
  ACCOUNT_EMAIL: 'pra_account_email',
  LAST_ANALYSIS: 'pra_last_analysis',
  USAGE_CACHE: 'pra_usage_cache',
  LANGUAGE: 'pra_language'
}
