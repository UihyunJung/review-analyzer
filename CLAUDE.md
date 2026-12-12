# Place Review Analyzer

Google Maps 장소 리뷰를 AI로 측면별(Food, Service, Value, Ambiance) 분석하는 크롬 확장.

## Free / Pro 구분

- **Free**: Aspect Scores만 표시 (블러 없음, summary + keywords 전부)
- **Pro Insights**: Highlights, Watch Out, Trend, Wait Time, Best For, Top Picks, Avoid, Tips, Review Highlights, History, Compare

## 빌드/테스트/린트

```bash
pnpm build          # Vite 빌드 (dist/) — main + content scripts 3단계
pnpm build:dev      # 개발용 빌드 (.env.development)
pnpm dev            # Vite 개발 서버
pnpm lint           # ESLint (src/ 대상)
pnpm format:check   # Prettier 체크 (src/ 대상)
pnpm typecheck      # tsc --noEmit (루트 + workers 두 tsconfig)
pnpm test           # vitest (tests/ + workers/tests/)
```

Workers (Cloudflare):
```bash
cd workers
npx wrangler deploy --config wrangler.toml              # 프로덕션
npx wrangler deploy --config wrangler.toml --env dev    # 개발
# 린트/포맷 (workers는 루트 pnpm lint에 포함 안 됨, 타입은 pnpm typecheck에 포함):
cd .. && npx eslint workers/src/
npx prettier --check 'workers/**/*.{ts,js}'
```

## 아키텍처

- **확장**: Vite + 바닐라 JS/TS (React 없음, average-down-extension 패턴)
- **UI**: Content Script Shadow DOM 모달 (SidePanel 아님)
- **백엔드 (분석)**: Cloudflare Workers — Vercel Gemini 프록시 경유 + 사용량 + 24h 캐시 + 히스토리/비교
- **백엔드 (Gemini 프록시)**: paddle-extensions-backend (Vercel) `/api/gemini` — Cloudflare HKG 리전 차단 대응
- **백엔드 (결제)**: paddle-extensions-backend (Vercel) — 공유
- **DB**: Supabase Free (usage, analysis_history) + DB 트리거 (cleanup_old_history) + RPC (migrate_usage — v0.4.0부터 확장은 호출하지 않음)
- **i18n**: en, ko, ja, zh-CN, zh-TW, de, es, fr, pt-BR, it (src/i18n/*.json + _locales/)
- **환경 분리**: `.env.development` / `.env.production` (Vite), `wrangler.toml [env.dev]` (Workers)
- **에러 분류 (v0.3.3+)**: Worker가 `errorCode` 문자열 반환 (`GEMINI_OVERLOADED`/`GEMINI_RATE_LIMIT`/`WORKERS_RATE_LIMIT`/`GEMINI_NOT_FOUND`/`GEMINI_ERROR`/`PARSE_FAILED`). 클라이언트는 503/GEMINI_ERROR에 한해 2s 대기 후 1회 자동 재시도 + "재시도 중…" UI. 최종 실패 시 코드별 i18n 메시지 + 선택적 "다시 시도" 버튼 (재시도 가능 에러에만)
- **프록시 인증 (2026-06)**: `/api/gemini`는 `X-Proxy-Secret` 헤더 필수 (Worker secret `GEMINI_PROXY_SECRET` = Vercel env, prod/preview 동일 값) + 모델 allowlist (`GEMINI_ALLOWED_MODELS`). 캐시 경로는 Gemini 미호출이라 인증 무관
- **운영 모니터링 (2026-06)**: Gemini 에러 시 `error-classify.ts`로 세부 분류 (CREDITS_DEPLETED/PROXY_AUTH_FAILED 등 critical, QUOTA_RATE_LIMIT/GOOGLE_OVERLOADED 등 warning) → Supabase `error_events` 적재 + RPC `record_error_and_check_alert` 판정 (critical 즉시, warning 10분 내 3건, 분류+env별 60분 dedup) → Telegram 알림. `ctx.waitUntil` fire-and-forget — 사용자 응답에 영향 없음. 사용자에게 보이는 메시지는 errorCode 매핑 그대로 (크레딧 소진도 errorRateLimit으로 표시 — 의도된 동작)
- **예시 장소 사용량 면제 (v0.3.4, 2026-12)**: 안내 페이지의 예시 장소(타이베이 鼎泰豐 101店)는 서버가 사용량을 차감하지 않고, 확장도 한도 검사를 건너뛴다. 장소를 바꿀 때는 `src/js/config.js`의 `SAMPLE_PLACE_URL`/`SAMPLE_PLACE_ID`와 `workers/src/routes/analyze.ts`의 `USAGE_EXEMPT_PLACE_IDS`를 **함께** 바꾸고 Worker를 먼저 배포할 것. 면제 분석은 `usage`에 기록되지 않음
- **사용량 식별 (v0.3.5, 2026-12)**: 사용량 키는 쿠키(`pra_uid`) 값, 쿠키가 없으면 installId (`workers/src/lib/usage-key.ts`). 쿠키 값은 쿠키가 없던 첫 요청의 installId이고, Worker가 `/analyze`·`/usage` 응답마다 내려 준다(400일). 확장을 삭제해도 쿠키가 남아 재설치 후에도 카운트가 이어진다. 확장은 이 두 요청에만 `credentials: 'include'`를 쓴다. **Pro 확인·결제는 installId로 조회하고, 로그인한 설치는 계정으로 이어진다 (아래 "계정 연결").** 쿠키 없는 무료 요청(구버전 확장, curl 등)은 IP당 일일 상한(`FREE_IP_DAILY_LIMIT`, 15회)이 추가로 걸린다 — IP 키는 `HMAC(IP+날짜)`를 UUID 모양으로 만든 값으로 `usage`에 함께 저장되며 버전 자리가 `8`이다 (`device_id like '________-____-8%'`). `usage`로 기기 수를 셀 때는 이 행을 빼고, 재설치한 기기는 `analysis_history`에서는 다른 device_id로 보인다는 점에 유의. `/usage?migrate=`(구매복원 이관)는 v0.4.0에서 제거됐다 (파라미터가 와도 무시). 2026-12-07 실측: 호스트 권한이 있는 확장 요청은 Chrome의 서드파티 쿠키 차단을 켜도 쿠키가 실렸다
- **계정 연결 (v0.4.0, 2026-12)**: Pro 구독은 Google 계정에 묶인다. 로그인은 확장이 아니라 결제 백엔드의 웹 페이지(`account.html`)에서 "Sign in with Google"로 하므로 **확장 권한은 그대로**다. 확장은 `account.html#installId=…&app=review_analyzer[&plan=…]` 탭을 열 뿐이고, 서버가 "설치 ↔ 계정"을 기억한다(Redis `link:<installId>`). 확장·Worker는 계속 `/api/status?id=<installId>` 하나만 부르고, 응답의 `account.email`(팝업 표시용)과 `usageKey`(Worker용)로 계정을 안다
  - **사용량**: Pro이고 로그인했을 때만 계정 키로 센다(여러 기기가 50회를 함께 사용). 무료는 로그인해도 쿠키 기준 3회
  - **히스토리·비교**: 로그인했으면 계정 키(무료 여부 무관), 아니면 installId (`resolveOwnerKey`)
  - **`usage`/`analysis_history`의 `device_id` 버전 자리(15번째 글자)**: `4` 기기(installId), `8` IP 상한 키, `9` 계정 키. 기기 수를 셀 때는 8·9를 빼고, 계정 행은 `device_id like '________-____-9%'`
  - **서버가 만든 키(8·9)는 클라이언트 값으로 받지 않는다**: `X-Device-ID`와 쿠키에서 거부하고(`isServerMadeKey`), 쿠키로 내려 주지도 않는다 — 남의 계정 키를 자기 ID처럼 보내는 것을 막는다
  - 결제는 로그인 페이지를 거쳐 계정에 묶인다. 이미 로그인한 설치는 로그인 화면을 건너뛰고, 계정이 이미 Pro면 결제 대신 안내가 나온다. 이메일 구매복원 UI는 제거(백엔드 `/api/restore`는 0.3.5와 다른 확장이 써서 남아 있음)
  - 로그인 직후 Worker의 Pro 확인 캐시(1분) 때문에 분석·히스토리 반영이 최대 1분 늦을 수 있다. 팝업은 `refresh=true`로 즉시 갱신
  - 계정 키를 만드는 시크릿·Google 클라이언트 설정은 백엔드 저장소의 `CLAUDE.md` 참고
- **출력 언어 보장 (2026-12)**: 요약 언어는 분석 시점의 확장 언어. 프롬프트에 언어를 영어+원어로 표기하고 해당 언어로도 지시하며, 결과의 문자 체계가 다르면 `output-language.ts` 판정으로 최대 2회 재생성. 가게 이름·카테고리와 리뷰 인용문(Pro)은 Google Maps에 표시된 글자 그대로라 확장 언어를 따르지 않음 (의도된 동작)

## 핵심 규칙

- API 키를 클라이언트에 절대 포함하지 않을 것
- 동적 콘텐츠는 `textContent`/`createElement` 사용, `innerHTML` 금지 (XSS 방지)
- 환경 변수: `import.meta.env.VITE_*` (Plasmo의 process.env 아님)
- 구독 조회는 installId 기준이고 Pro는 Google 계정에 연결된다 (Supabase Auth 불필요 — 아키텍처의 "계정 연결" 참고). 무료 사용량은 쿠키 기준 ("사용량 식별" 참고)
- 계정 키(`acct_…`)와 Google 토큰은 확장에 두지 않는다. 확장이 아는 것은 installId와 표시용 이메일뿐

## 파일 구조

- `popup.html` + `src/js/ui.ts` — Popup (언어선택, 구독 상태, 결제 UI, 로그인 입구·계정 표시·로그아웃)
- `welcome.html` + `src/js/welcome.ts` + `src/css/welcome.css` — 새 설치 시 한 번 열리는 안내 탭 (사용법 3단계 + 예시 장소 버튼, `SAMPLE_PLACE_URL`은 config.js)
- `src/contents/modal.ts` + `src/css/modal.css` — Shadow DOM 모달 (분석 결과 + 히스토리 + 비교)
- `src/contents/google-maps-review.ts` — Google Maps Content Script
- `src/background.js` — Service Worker (구독 체크 + 분석 + 사용량 + 히스토리 + 비교 + 새 설치 시 안내 탭 열기)
- `src/js/i18n.js` — 다국어 시스템
- `src/js/config.js` — API URL, 상수, storage 키
- `src/js/subscription.js` — openCheckout·openSignIn(백엔드 로그인 페이지 탭 열기), signOut(`/api/account-unlink`), refreshStatus
- `src/lib/scrapers/*.ts` — 스크래퍼 (Overview 탭 전환 → h1/카테고리 추출)
- `src/contents/error-message-key.ts` — errorCode → i18n 키 매핑 (순수 함수, 테스트 대상)
- `workers/src/routes/analyze.ts` — 분석 (Gemini 프록시 경유, Pro 프롬프트 확장, errorCode 응답)
- `workers/src/routes/usage.ts` — 사용량 조회 (`identifiedBy`: cookie / install / account)
- `workers/src/routes/history.ts` — Pro 전용 분석 히스토리 (소유 키: 로그인했으면 계정 키)
- `workers/src/routes/compare.ts` — Pro 전용 장소 비교
- `workers/src/lib/gemini.ts` — Vercel 프록시 경유 Gemini 호출 + `GeminiError` 클래스
- `workers/src/lib/error-mapping.ts` — status → errorCode 순수 함수 (테스트 대상)
- `workers/src/lib/error-classify.ts` — 운영자 알림용 세부 분류 순수 함수 (error-mapping과 독립, 서로 import 금지)
- `workers/src/lib/output-language.ts` — AI 출력이 요청 언어의 문자 체계인지 판정하는 순수 함수 (테스트 대상). analyze가 어긋난 결과를 감지해 최대 2회 재생성 (2026-12: ja 요청 + 한국어 리뷰에서 한국어로 답한 문제 대응)
- `workers/src/lib/usage-key.ts` — 사용량 키 결정(Pro+로그인이면 계정 키, 아니면 쿠키 우선·없으면 installId), 히스토리 소유 키, 쿠키 생성·파싱, IP 상한 키 생성 (순수 함수, 테스트 대상)
- `workers/src/lib/validate.ts` — ID 형식 검사, 서버가 만든 키(버전 자리 8·9) 판별
- `workers/src/lib/alert.ts` — Telegram 알림 (포맷 순수 함수 + RPC 판정 + 발송, fire-and-forget)
- `workers/sql/error-monitoring.sql` — error_events/error_alert_state/RPC 마이그레이션 사본 (DB가 원본)
- `workers/src/lib/premium.ts` — Pro 체크 + 계정 사용량 키 (`{ isPro, accountKey }`, 1분 캐시, skipCache 옵션)
- `workers/tsconfig.json` — workers 전용 TS 설정 (루트 tsconfig는 workers 제외)
- `tests/contents/error-message-key.test.ts`, `workers/tests/error-code-mapping.test.ts`, `workers/tests/error-classify.test.ts`, `workers/tests/alert-format.test.ts`, `workers/tests/output-language.test.ts`, `workers/tests/usage-key.test.ts`, `tests/i18n/welcome-keys.test.ts` — 자동 테스트

## 운영 주의사항

- **wrangler secret은 반드시 `secret bulk` (JSON 파일) 사용** — PowerShell 파이프(`'값' | wrangler secret put`)는 trailing CR(\r)이 값에 포함돼 인증 실패를 유발함 (2026-06-11 실제 발생)
- 시크릿 변경은 재배포 없이 즉시 반영됨. prod(`--env` 없음)와 `--env dev` 각각 설정 필요
- **툴체인 (2026-10-28 일괄 업데이트)**: Node 24 / pnpm 9.15.9(packageManager 필드와 일치시킬 것), TS 6.0.x, Vite 8(Rolldown), Vitest 5, ESLint 10. **TypeScript 7은 올리지 말 것** — @typescript-eslint peer 범위가 `<6.1.0`이라 lint가 깨짐. 의존성은 전부 devDependencies라 업데이트만으로는 배포본에 영향 없음. Vite 8 빌드는 v0.3.4에서 처음 배포했고 제출 전 수동 확인 완료 (2026-12-04)
- **dev와 prod Worker는 같은 Supabase DB를 쓴다** — dev 테스트 호출도 운영 `usage`/`analysis_history`에 기록됨. 테스트는 placeId를 비워서 하고(실제 장소 ID로 보내면 결과가 24h 캐시로 실사용자에게 나감) 끝나면 행을 지울 것
- **dev 빌드 검증 시 주의**: `pnpm build`는 prod Worker에 붙는다. dev Worker로 확인하려면 `pnpm build:dev`를 쓰고, 운영과 같은 조건(호스트 권한)을 보려면 `dist/manifest.json`의 `host_permissions`에 dev Worker 주소를 임시로 추가한다 (2026-12-07 prod 빌드로 잘못 테스트해 혼선이 있었음)
- **Worker 시크릿 `IP_HASH_SECRET`**: IP 상한 키용. 없으면 IP 상한이 조용히 꺼진다 (쿠키 식별은 동작). prod·dev 각각 설정
- **로그인 테스트 (v0.4.0)**: dev 빌드는 sandbox 백엔드(Vercel preview)에 붙는다. preview와 production이 **같은 Redis**를 쓰므로 테스트로 생긴 `link:*`·`sub:acct_*`·테스트 구독의 `paddle_sub:*`와 DB의 버전 자리 9 행을 끝나고 지울 것. Google 동의 화면이 "테스트" 상태면 등록한 테스트 사용자만 로그인된다
- **릴리스 절차·다음 과제**는 `TODO.md` 참고 (`cws-description.txt` Changelog 선반영, 사용자 식별 개편 — 1단계 쿠키는 v0.3.5, 2단계 Pro Google 로그인은 v0.4.0으로 구현. 출시까지 남은 일은 TODO.md)

## TODO

- **i18n 키 네이밍 컨벤션 도입**: 현재 프로젝트는 도메인별 prefix 컨벤션 없음. `networkError`(popup checkout용), `errorNetwork`(분석 플로우용), `errorOverloaded`/`errorRateLimit` 등 접미어/접두어 혼재. 일관된 `error_<domain>_<reason>` 형식(예: `errorCheckoutNetwork`, `errorAnalyzeNetwork`) 도입 검토. 리팩터 부담 있으므로 후속 과제.
