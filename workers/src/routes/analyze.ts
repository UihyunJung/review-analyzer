import type { ExecutionContext } from '@cloudflare/workers-types'
import type { Env } from '../index'
import { callGemini, GeminiError } from '../lib/gemini'
import { geminiStatusToErrorCode } from '../lib/error-mapping'
import { classifyGeminiError, classifyParseError, classifyFetchError } from '../lib/error-classify'
import { reportGeminiFailure } from '../lib/alert'
import { supabaseRpc, supabaseQuery } from '../lib/supabase'
import {
  validateRequestSize,
  SizeError,
  UsageExceededError,
  ValidationError
} from '../lib/validate'
import { extractIdentity, AuthError } from '../lib/auth'
import { checkPremium } from '../lib/premium'
import { collectSummaryText, outputMatchesLang } from '../lib/output-language'
import {
  readUsageCookie,
  resolveUsageKey,
  resolveOwnerKey,
  resolveIpUsageKey
} from '../lib/usage-key'

// 응답 스키마:
// 성공:     { success: true, data: {...} }
// 한도초과:  { success: false, exceeded: true, error: string }  — errorCode 없음, 기존 402 플로우 유지
// Gemini:   { success: false, errorCode: 'GEMINI_OVERLOADED' | 'GEMINI_RATE_LIMIT' | 'GEMINI_NOT_FOUND' | 'GEMINI_ERROR' }
// 파싱실패: { success: false, errorCode: 'PARSE_FAILED' }
// 기타:     { success: false, error: string }  — validation/auth 등 (errorCode 없음)
// 한도초과에는 기기(쿠키/installId) 한도와, 쿠키 없는 무료 요청의 IP 일일 상한이 모두 포함된다 (응답은 같다)
// 상호배타: exceeded와 errorCode는 동시 존재 불가

const MAX_REVIEWS = 50
const MAX_REVIEW_LENGTH = 500
const MAX_BODY_BYTES = 100 * 1024 // 100KB

interface Review {
  id: string
  text: string
  rating: number
  author: string
  language?: string
}

interface AnalyzeBody {
  reviews: Review[]
  placeInfo: {
    placeId: string
    name: string
    url: string
    category: string
  }
  site: string
  lang?: string
}

// 영어 이름 + 원어 이름을 함께 쓴다. 원어 이름만 쓰면(예: '日本語') 리뷰가 다른 언어일 때
// 모델이 리뷰 언어로 답하는 경우가 있었다 (2026-12-03, ja 요청에 한국어 응답).
const LANG_NAMES: Record<string, string> = {
  en: 'English',
  ko: 'Korean (한국어)',
  ja: 'Japanese (日本語)',
  'zh-CN': 'Simplified Chinese (简体中文)',
  'zh-TW': 'Traditional Chinese (繁體中文)',
  de: 'German (Deutsch)',
  es: 'Spanish (Español)',
  fr: 'French (Français)',
  'pt-BR': 'Brazilian Portuguese (Português)',
  it: 'Italian (Italiano)'
}

// 출력 언어 지시를 해당 언어 자체로도 적는다 — 영어 지시만으로는 ja 요청 + 한국어 리뷰에서 무시됐다.
const LANG_DIRECTIVES: Record<string, string> = {
  en: 'Write your answer in English, even if the reviews are in another language.',
  ko: '리뷰가 다른 언어로 쓰여 있어도 반드시 한국어로 번역해서 작성하세요.',
  ja: 'レビューが韓国語など他の言語で書かれていても、必ず日本語に翻訳して日本語で書いてください。',
  'zh-CN': '即使评论是用其他语言写的，也必须翻译成简体中文并用简体中文书写。',
  'zh-TW': '即使評論是用其他語言寫的，也必須翻譯成繁體中文並用繁體中文書寫。',
  de: 'Schreibe die Antwort auf Deutsch, auch wenn die Bewertungen in einer anderen Sprache verfasst sind.',
  es: 'Escribe la respuesta en español, aunque las reseñas estén en otro idioma.',
  fr: 'Rédige la réponse en français, même si les avis sont dans une autre langue.',
  'pt-BR': 'Escreva a resposta em português, mesmo que as avaliações estejam em outro idioma.',
  it: 'Scrivi la risposta in italiano, anche se le recensioni sono in un’altra lingua.'
}

// JSON 예시의 자리표시자도 출력 언어로 적는다 (예시가 영어면 리뷰 언어 쪽으로 끌려가는 경우가 있었다).
const LANG_PLACEHOLDERS: Record<string, { summary: string; keyword: string }> = {
  en: { summary: '1-2 sentence summary in English', keyword: 'keyword' },
  ko: { summary: '한국어로 쓴 1~2문장 요약', keyword: '키워드' },
  ja: { summary: '日本語で書いた1〜2文の要約', keyword: 'キーワード' },
  'zh-CN': { summary: '用简体中文写的一到两句总结', keyword: '关键词' },
  'zh-TW': { summary: '用繁體中文寫的一到兩句總結', keyword: '關鍵詞' },
  de: { summary: 'Zusammenfassung in 1–2 Sätzen auf Deutsch', keyword: 'Stichwort' },
  es: { summary: 'Resumen de 1 o 2 frases en español', keyword: 'palabra clave' },
  fr: { summary: 'Résumé en 1 ou 2 phrases en français', keyword: 'mot-clé' },
  'pt-BR': { summary: 'Resumo de 1 a 2 frases em português', keyword: 'palavra-chave' },
  it: { summary: 'Riassunto di 1-2 frasi in italiano', keyword: 'parola chiave' }
}

function buildSystemPrompt(category: string, site: string, lang: string): string {
  const langName = LANG_NAMES[lang] || 'English'
  const ph = LANG_PLACEHOLDERS[lang] || LANG_PLACEHOLDERS.en

  return `You are a review analyst for Google Maps places. Analyze the provided reviews for a ${category || 'place'}.
Reviews may be in multiple languages — analyze all regardless of language.

CRITICAL RULES:
1. Return ONLY valid JSON. No markdown, no code blocks, no text before or after the JSON.
2. All JSON keys MUST be exactly as shown below (English, lowercase). Never translate or change the keys.
3. OUTPUT LANGUAGE: ${langName}. All JSON string values (summary, keywords, highlights, warnings) MUST be written in ${langName}.
4. The reviews are often written in a different language than ${langName}. Do NOT answer in the language of the reviews — translate what you learn from them and write in ${langName}. Only proper nouns (place or dish names) may stay as written.
   ${LANG_DIRECTIVES[lang] || LANG_DIRECTIVES.en}

Return this exact JSON structure:
{
  "aspects": [
    { "aspect": "food", "score": 8.5, "summary": "${ph.summary}", "keywords": ["${ph.keyword}1", "${ph.keyword}2"] },
    { "aspect": "service", "score": 6.2, "summary": "${ph.summary}", "keywords": ["${ph.keyword}1"] },
    { "aspect": "value", "score": 7.8, "summary": "${ph.summary}", "keywords": ["${ph.keyword}1"] },
    { "aspect": "ambiance", "score": 9.1, "summary": "${ph.summary}", "keywords": ["${ph.keyword}1"] }
  ],
  "highlights": ["Point 1 in ${langName}", "Point 2", "Point 3"],
  "warnings": ["Warning 1 in ${langName}", "Warning 2", "Warning 3"]
}
The "aspect" field MUST be one of exactly these values: "food", "service", "value", "ambiance". Do NOT use any other aspect names.
Scores are 0-10. Only include relevant aspects (e.g. skip "food" for a hotel).
Be concise. Each summary should be 1-2 sentences max.`
}

function buildProSystemPrompt(category: string, site: string, lang: string): string {
  const langName = LANG_NAMES[lang] || 'English'
  const base = buildSystemPrompt(category, site, lang)
  return (
    base +
    `

Also include these additional fields in the JSON (keys in English, values in ${langName}):
"trend": { "recentSentiment": "positive|negative|mixed", "previousSentiment": "positive|negative|mixed", "direction": "improving|declining|stable", "reason": "reason in ${langName}" },
"waitTime": { "estimate": "estimated wait in ${langName} or insufficient data", "basedOn": numberOfReviewsMentioningWait },
"bestFor": ["suggestion1 in ${langName}", "suggestion2", "suggestion3"],
"topPicks": ["top recommendation based on reviews in ${langName}", "pick2", "pick3"],
"avoid": ["thing to avoid based on reviews in ${langName}", "avoid2"],
"tips": ["practical tip for visitors in ${langName}", "tip2", "tip3"],
"topReviews": [{"aspect": "food", "quote": "exact quote from a review, max 80 characters", "rating": 5}, {"aspect": "service", "quote": "...", "rating": 3}]
For topPicks/avoid/tips: adapt to the place category (e.g. menu items for restaurants, room types for hotels, visit tips for attractions).
For topReviews: select 2-4 representative quotes, one per aspect. Each quote must be max 80 characters.
If fewer than 3 reviews mention wait times, return estimate as "insufficient data".
If data is insufficient for a field, return an empty array.`
  )
}

function buildUserMessage(reviews: Review[], lang: string): string {
  const langName = LANG_NAMES[lang] || 'English'
  const reviewTexts = reviews.map((r, i) => `[${i + 1}] (${r.rating}★) ${r.text}`).join('\n')
  return `Analyze these ${reviews.length} reviews:\n\n${reviewTexts}\n\nReminder: write every JSON string value in ${langName}, regardless of the language of the reviews above. ${LANG_DIRECTIVES[lang] || LANG_DIRECTIVES.en}`
}

// 사용량을 차감하지 않는 장소 — 확장 안내 페이지(welcome.html)의 예시 장소 (타이베이 鼎泰豐 101店).
// 클라이언트 src/js/config.js 의 SAMPLE_PLACE_ID / SAMPLE_PLACE_URL 과 같은 장소여야 한다.
const USAGE_EXEMPT_PLACE_IDS = new Set(['0x3442abb6e8257741:0x51d2055f43274319'])

// 쿠키 없는 무료 요청에 거는 IP당 일일 상한의 기본값 (env.FREE_IP_DAILY_LIMIT로 조정)
const DEFAULT_FREE_IP_DAILY_LIMIT = 15

// 출력 언어가 어긋났을 때의 재생성 횟수 상한 (첫 호출 제외)
const MAX_LANG_RETRIES = 2

/** JSON 그대로, 안 되면 본문에서 {...} 부분만 뽑아 파싱. 실패하면 null. */
function parseJsonLoose(text: string): Record<string, unknown> | null {
  for (const candidate of [text, text.match(/\{[\s\S]*\}/)?.[0]]) {
    if (!candidate) continue
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
    } catch {
      // 다음 후보 시도
    }
  }
  return null
}

function computeLanguageBreakdown(reviews: Review[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const r of reviews) {
    const lang = r.language || 'unknown'
    counts[lang] = (counts[lang] || 0) + 1
  }
  return counts
}

export async function handleAnalyze(
  request: Request,
  env: Env,
  jsonResponse: (data: unknown, status?: number) => Response,
  errorResponse: (message: string, status: number) => Response,
  errorCodeResponse: (errorCode: string, status: number) => Response,
  ctx: ExecutionContext
): Promise<Response> {
  try {
    // 1. 인증: X-Device-ID → installId
    const identity = extractIdentity(request)

    // 2. 요청 크기 검증
    validateRequestSize(request.headers.get('Content-Length'), MAX_BODY_BYTES)

    // 3. Body 파싱 + 입력 검증
    const body = (await request.json()) as AnalyzeBody

    if (!body.reviews || !Array.isArray(body.reviews)) {
      return errorResponse('reviews array required', 400)
    }
    if (body.reviews.length > MAX_REVIEWS) {
      return errorResponse(`Maximum ${MAX_REVIEWS} reviews allowed`, 400)
    }
    if (body.reviews.some((r) => r.text && r.text.length > MAX_REVIEW_LENGTH)) {
      return errorResponse(`Review text exceeds ${MAX_REVIEW_LENGTH} chars`, 400)
    }

    // 바디 크기 fallback 검증 (Content-Length 헤더 없었을 경우)
    const bodyStr = JSON.stringify(body)
    if (new TextEncoder().encode(bodyStr).length > MAX_BODY_BYTES) {
      return errorResponse('Request body too large', 413)
    }

    // 4. Pro 체크 + lang 검증
    const installId = identity.deviceId
    const entitlement = await checkPremium(installId, env)
    const isPro = entitlement.isPro
    const placeId = body.placeInfo?.placeId ?? ''
    const site = body.site ?? 'google_maps'
    const lang = LANG_NAMES[body.lang || 'en'] ? body.lang || 'en' : 'en'
    const usageExempt = USAGE_EXEMPT_PLACE_IDS.has(placeId)

    // 사용량 키: 로그인한 Pro는 계정, 그 외는 쿠키, 쿠키가 없으면 installId (lib/usage-key.ts).
    // 히스토리는 로그인했으면 계정 키에, 아니면 installId에 저장한다.
    const usageKey = resolveUsageKey(
      readUsageCookie(request.headers.get('Cookie')),
      installId,
      entitlement
    )
    const ownerKey = resolveOwnerKey(installId, entitlement.accountKey)
    // 이번 요청에서 카운트를 올린 키들 — 분석이 실패하면 전부 되돌린다
    const chargedKeys: string[] = []
    const refundUsage = async () => {
      for (const key of chargedKeys.splice(0)) {
        try {
          await supabaseRpc(env, 'decrement_usage', { p_device_id: key })
        } catch (err) {
          console.error('[Rollback failed]', err)
        }
      }
    }

    // 5. 캐시 확인 — 같은 place_id + site + lang + isPro의 24시간 이내 분석 결과 재사용
    let cachedSummary: Record<string, unknown> | null = null
    let cachedModel = ''

    if (placeId) {
      try {
        const cacheQuery = `analysis_history?place_id=eq.${encodeURIComponent(placeId)}&site=eq.${encodeURIComponent(site)}&created_at=gte.${new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()}&order=created_at.desc&limit=10`
        const cacheResult = (await supabaseQuery(env, cacheQuery)) as Array<{
          summary: Record<string, unknown>
          model: string
          prompt_version: string
        }>
        const match = cacheResult?.find(
          (r) =>
            r.prompt_version === env.PROMPT_VERSION &&
            (r.summary as Record<string, unknown>)?._lang === lang &&
            (r.summary as Record<string, unknown>)?._isPro === isPro
        )
        if (match) {
          cachedSummary = match.summary
          cachedModel = match.model
        }
      } catch {
        // cache query failed — proceed without cache
      }
    }

    let summary: Record<string, unknown>
    let model: string

    if (cachedSummary) {
      // 캐시 히트 — 사용량 카운트 없이 즉시 반환
      summary = cachedSummary
      model = cachedModel
    } else {
      // 6. 사용량 카운트 (캐시 미스일 때만). 안내 페이지의 예시 장소는 차감하지 않는다.
      if (!usageExempt) {
        const limit = isPro ? parseInt(env.PRO_DAILY_LIMIT, 10) : parseInt(env.FREE_DAILY_LIMIT, 10)
        const usageParams = { p_device_id: usageKey.key, p_limit: limit }
        const usageResult = (await supabaseRpc(env, 'increment_usage', usageParams)) as Array<{
          new_count: number
          exceeded: boolean
        }>

        if (usageResult[0]?.exceeded) {
          return jsonResponse(
            { success: false, exceeded: true, error: 'Daily analysis limit reached' },
            402
          )
        }
        chargedKeys.push(usageKey.key)

        // 6.5 쿠키가 없는 무료 요청은 IP당 일일 상한을 추가로 건다 (재설치·쿠키 차단 우회 대응).
        // 안전망이므로 적용할 수 없거나(IP 모름, 시크릿 미설정) 실패하면 막지 않고 진행한다.
        if (!isPro && usageKey.source === 'install') {
          if (!env.IP_HASH_SECRET) console.warn('[IP cap] IP_HASH_SECRET not set — skipped')
          try {
            const ipKey = await resolveIpUsageKey(
              request.headers.get('CF-Connecting-IP'),
              new Date().toISOString().split('T')[0],
              env.IP_HASH_SECRET
            )
            if (ipKey) {
              const ipLimit =
                parseInt(env.FREE_IP_DAILY_LIMIT ?? '', 10) || DEFAULT_FREE_IP_DAILY_LIMIT
              const ipResult = (await supabaseRpc(env, 'increment_usage', {
                p_device_id: ipKey,
                p_limit: ipLimit
              })) as Array<{ new_count: number; exceeded: boolean }>
              if (ipResult[0]?.exceeded) {
                await refundUsage()
                return jsonResponse(
                  { success: false, exceeded: true, error: 'Daily analysis limit reached' },
                  402
                )
              }
              chargedKeys.push(ipKey)
            }
          } catch (err) {
            console.error('[IP cap failed]', err)
          }
        }
      }

      // 7. Gemini API 호출 (실패 시 카운트 롤백)
      const systemPrompt = isPro
        ? buildProSystemPrompt(body.placeInfo?.category ?? '', site, lang)
        : buildSystemPrompt(body.placeInfo?.category ?? '', site, lang)
      const userMessage = buildUserMessage(body.reviews, lang)
      let geminiText: string
      try {
        const result = await callGemini(env, systemPrompt, userMessage)
        geminiText = result.text
        model = result.model
      } catch (err) {
        await refundUsage()
        // 운영자 알림 (fire-and-forget — 사용자 응답에 영향 없음)
        if (err instanceof GeminiError) {
          const errorCode = geminiStatusToErrorCode(err.status)
          reportGeminiFailure(env, ctx, classifyGeminiError(err.status, err.message), {
            status: err.status,
            errorCode,
            detail: err.message
          })
          return errorCodeResponse(errorCode, err.status)
        }
        const fetchMessage = err instanceof Error ? err.message : String(err)
        reportGeminiFailure(env, ctx, classifyFetchError(fetchMessage), {
          status: 0,
          errorCode: 'GEMINI_ERROR',
          detail: fetchMessage
        })
        return errorCodeResponse('GEMINI_ERROR', 502)
      }

      // 8. JSON 파싱
      let analysisResult: Record<string, unknown>
      try {
        analysisResult = JSON.parse(geminiText)
      } catch {
        const jsonMatch = geminiText.match(/\{[\s\S]*\}/)
        if (jsonMatch) {
          try {
            analysisResult = JSON.parse(jsonMatch[0])
          } catch {
            await refundUsage()
            reportGeminiFailure(env, ctx, classifyParseError(), {
              status: 502,
              errorCode: 'PARSE_FAILED',
              detail: geminiText.slice(0, 1000)
            })
            return errorCodeResponse('PARSE_FAILED', 502)
          }
        } else {
          await refundUsage()
          reportGeminiFailure(env, ctx, classifyParseError(), {
            status: 502,
            errorCode: 'PARSE_FAILED',
            detail: geminiText.slice(0, 1000)
          })
          return errorCodeResponse('PARSE_FAILED', 502)
        }
      }

      // 8.5 출력 언어 검사 — 요청 언어와 문자 체계가 다르면 다시 생성한다.
      // 재생성이 실패하거나 계속 어긋나도 에러로 만들지 않고 마지막으로 얻은 결과를 그대로 쓴다.
      for (
        let retry = 0;
        retry < MAX_LANG_RETRIES && !outputMatchesLang(lang, collectSummaryText(analysisResult));
        retry++
      ) {
        console.warn(`[Lang mismatch] requested=${lang} retry=${retry + 1}`)
        try {
          const again = await callGemini(env, systemPrompt, userMessage)
          const parsed = parseJsonLoose(again.text)
          if (parsed) {
            analysisResult = parsed
            model = again.model
          }
        } catch {
          break
        }
      }

      // 9. languageBreakdown 서버사이드 집계
      const languageBreakdown = computeLanguageBreakdown(body.reviews)
      summary = { ...analysisResult, languageBreakdown, _lang: lang, _isPro: isPro }

      // 10. analysis_history에 저장 (원문 미저장)
      try {
        await supabaseQuery(env, 'analysis_history', {
          method: 'POST',
          body: {
            device_id: ownerKey,
            place_id: placeId,
            place_name: body.placeInfo?.name ?? '',
            place_url: body.placeInfo?.url ?? '',
            place_category: body.placeInfo?.category ?? '',
            summary,
            review_count: body.reviews.length,
            site,
            model,
            prompt_version: env.PROMPT_VERSION
          },
          headers: { Prefer: 'return=minimal' }
        })
      } catch {
        // 히스토리 저장 실패해도 분석 결과는 반환
      }
    }

    // 11. 응답
    return jsonResponse({
      success: true,
      data: {
        ...summary,
        reviewCount: body.reviews.length,
        model,
        promptVersion: env.PROMPT_VERSION,
        isPro,
        cached: !!cachedSummary
      }
    })
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err.message, 401)
    if (err instanceof SizeError) return errorResponse(err.message, 413)
    if (err instanceof UsageExceededError) {
      return jsonResponse({ success: false, exceeded: true, error: err.message }, 402)
    }
    if (err instanceof ValidationError) return errorResponse(err.message, 400)

    // device_id 검증 실패
    if (err instanceof Error && err.message.includes('device_id')) {
      return errorResponse(err.message, 400)
    }
    if (err instanceof Error && err.message.includes('X-Device-ID')) {
      return errorResponse(err.message, 401)
    }

    const message = err instanceof Error ? err.message : 'Internal server error'
    return errorResponse(message, 500)
  }
}
