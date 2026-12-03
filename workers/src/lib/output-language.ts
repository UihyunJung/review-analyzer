// AI 출력이 요청한 언어의 문자 체계로 쓰였는지 판정하는 순수 함수 (테스트 대상).
// gemini-2.5-flash-lite가 "일본어 요청 + 한국어 리뷰"에서 지시를 무시하고 한국어로 답한 사례(2026-12-03)가 있어,
// analyze 라우트가 이 판정으로 어긋난 결과를 감지해 재생성한다.
// 문자 체계만 본다 — 같은 라틴 문자권(영어/독일어/스페인어 등)끼리는 구분하지 못한다.

const HANGUL = /[가-힯]/g
const KANA = /[぀-ヿ]/g
const HAN = /[一-鿿]/g
const LATIN = /[A-Za-zÀ-ɏ]/g

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0
}

/** 분석 결과에서 판정에 쓸 문장(측면별 summary)만 모은다. 키워드는 고유명사가 많아 제외. */
export function collectSummaryText(result: Record<string, unknown>): string {
  const aspects = Array.isArray(result.aspects) ? result.aspects : []
  return aspects
    .map((a) => (a && typeof a === 'object' ? (a as { summary?: unknown }).summary : ''))
    .filter((s): s is string => typeof s === 'string' && s !== '')
    .join(' ')
}

/** text가 lang의 문자 체계로 쓰였으면 true. 판정할 글자가 없으면 true(재시도하지 않음). */
export function outputMatchesLang(lang: string, text: string): boolean {
  const hangul = count(text, HANGUL)
  const kana = count(text, KANA)
  const han = count(text, HAN)
  const latin = count(text, LATIN)
  const total = hangul + kana + han + latin
  if (total === 0) return true

  if (lang === 'ko') return hangul / total >= 0.3
  // 일본어 문장은 한자가 많아도 조사·어미에 가나가 반드시 섞인다
  if (lang === 'ja') return kana / total >= 0.1 && hangul / total < 0.2
  if (lang === 'zh-CN' || lang === 'zh-TW') {
    return han / total >= 0.5 && hangul / total < 0.2 && kana / total < 0.2
  }
  // en, de, es, fr, pt-BR, it
  return latin / total >= 0.6
}
