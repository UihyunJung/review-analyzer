import { getDefaultLanguage, setLanguage, t, applyI18n } from './i18n.js'
import { STORAGE_KEYS, FREE_DAILY_LIMIT, SAMPLE_PLACE_URL } from './config.js'

// 저장된 언어 복원 또는 브라우저 기본 언어 (팝업 ui.ts와 같은 규칙).
// chrome.storage가 없는 환경(Vite 개발 서버 미리보기)에서는 브라우저 언어만 사용.
async function resolveLanguage(): Promise<string> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEYS.LANGUAGE)
      const saved = data[STORAGE_KEYS.LANGUAGE]
      if (typeof saved === 'string' && saved) return saved
    } catch {
      // storage 읽기 실패 — 브라우저 언어로 진행
    }
  }
  return getDefaultLanguage()
}

async function init() {
  const lang = await resolveLanguage()
  setLanguage(lang)
  document.documentElement.lang = lang
  applyI18n()

  const mockButton = document.getElementById('mock-button')
  if (mockButton) mockButton.textContent = '★ ' + t('analyzeButton')

  const freeNote = document.getElementById('free-note')
  if (freeNote) {
    freeNote.textContent = t('welcomeFreeNote').replace('{count}', String(FREE_DAILY_LIMIT))
  }

  const tryButton = document.getElementById('try-button') as HTMLAnchorElement | null
  if (tryButton) tryButton.href = SAMPLE_PLACE_URL
}

init()
