import type { ExecutionContext } from '@cloudflare/workers-types'
import { handleAnalyze } from './routes/analyze'
import { handleUsage } from './routes/usage'
import { handleHistory } from './routes/history'
import { handleCompare } from './routes/compare'
import { isRateLimited } from './lib/rate-limit'
import { readUsageCookie, buildUsageCookie } from './lib/usage-key'
import { UUID_REGEX, isServerMadeKey } from './lib/validate'

export interface Env {
  GEMINI_API_KEY: string
  GEMINI_MODEL: string
  GEMINI_PROXY_SECRET: string
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  PROMPT_VERSION: string
  FREE_DAILY_LIMIT: string
  PRO_DAILY_LIMIT: string
  PADDLE_BACKEND_URL: string
  ENV_LABEL: string
  TELEGRAM_BOT_TOKEN?: string
  TELEGRAM_CHAT_ID?: string
  ALLOWED_ORIGINS?: string
  /** IP 일일 상한 키를 만드는 HMAC 키. 없으면 IP 상한을 건너뛴다. */
  IP_HASH_SECRET?: string
  /** 쿠키 없는 무료 요청의 IP당 일일 상한 (기본 15) */
  FREE_IP_DAILY_LIMIT?: string
}

function isAllowedOrigin(origin: string, env: Env): boolean {
  // Origin 없는 요청 허용 — curl, 서버→서버 등. device_id 검증으로 인증됨.
  if (!origin) return true
  if (origin.startsWith('chrome-extension://')) return true
  if (env.ALLOWED_ORIGINS) {
    const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim())
    if (allowed.includes(origin)) return true
  }
  return false
}

function corsHeaders(origin: string): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin || 'null',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Device-ID',
    // 확장이 credentials: 'include'로 사용량 쿠키를 주고받는다
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin'
  }
}

function makeJsonResponse(origin: string) {
  return (data: unknown, status = 200): Response =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) }
    })
}

function makeErrorResponse(origin: string) {
  return (message: string, status: number): Response =>
    makeJsonResponse(origin)({ success: false, error: message }, status)
}

function makeErrorCodeResponse(origin: string) {
  return (errorCode: string, status: number): Response =>
    makeJsonResponse(origin)({ success: false, errorCode }, status)
}

/**
 * 사용량 쿠키를 응답에 붙인다. 값은 이미 받은 쿠키, 없으면 이번 요청의 installId.
 * 매 응답마다 내려 수명(400일)을 갱신한다. 식별자가 없거나 형식이 틀리면 붙이지 않는다.
 */
function withUsageCookie(request: Request, response: Response): Response {
  const installId = request.headers.get('X-Device-ID')
  const id =
    readUsageCookie(request.headers.get('Cookie')) ??
    // 서버가 만든 키(IP 키·계정 키) 모양의 값은 쿠키로 내려 주지 않는다 (요청 자체도 400으로 거부된다)
    (installId && UUID_REGEX.test(installId) && !isServerMadeKey(installId) ? installId : null)
  if (!id) return response
  const result = new Response(response.body, response)
  result.headers.append('Set-Cookie', buildUsageCookie(id))
  return result
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    const origin = request.headers.get('Origin') ?? ''

    if (!isAllowedOrigin(origin, env)) {
      return new Response(JSON.stringify({ success: false, error: 'Origin not allowed' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      })
    }

    const jsonResponse = makeJsonResponse(origin)
    const errorResponse = makeErrorResponse(origin)
    const errorCodeResponse = makeErrorCodeResponse(origin)

    const clientIp = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    if (isRateLimited(clientIp)) {
      return errorCodeResponse('WORKERS_RATE_LIMIT', 429)
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) })
    }

    try {
      switch (path) {
        case '/analyze':
          if (request.method !== 'POST') return errorResponse('Method not allowed', 405)
          return withUsageCookie(
            request,
            await handleAnalyze(request, env, jsonResponse, errorResponse, errorCodeResponse, ctx)
          )

        case '/usage':
          if (request.method !== 'GET') return errorResponse('Method not allowed', 405)
          return withUsageCookie(
            request,
            await handleUsage(request, env, jsonResponse, errorResponse)
          )

        case '/history':
          if (request.method !== 'GET') return errorResponse('Method not allowed', 405)
          return handleHistory(request, env, jsonResponse, errorResponse)

        case '/compare':
          if (request.method !== 'POST') return errorResponse('Method not allowed', 405)
          return handleCompare(request, env, jsonResponse, errorResponse)

        default:
          return errorResponse('Not found', 404)
      }
    } catch (err) {
      console.error('[Workers Error]', path, err)
      const message = err instanceof Error ? err.message : 'Internal server error'
      return errorResponse(message, 500)
    }
  }
}
