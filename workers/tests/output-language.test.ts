import { describe, it, expect } from 'vitest'
import { collectSummaryText, outputMatchesLang } from '../src/lib/output-language'

const KO = '샤오롱바오가 특히 호평을 받았으며, 육즙이 풍부하고 피가 얇다는 평이 많았습니다.'
const JA = '小籠包は肉汁たっぷりで皮が薄く、特にトリュフ小籠包が好評です。'
const ZH_TW = '招牌小籠包以多汁和薄皮廣受好評，蝦仁炒飯也備受推薦。'
const EN = 'The xiaolongbao received high praise for their juicy filling and thin skin.'
const DE = 'Die Speisen sind generell sehr gut und frisch zubereitet, mit vielen Optionen.'

describe('outputMatchesLang', () => {
  it('accepts text written in the requested language', () => {
    expect(outputMatchesLang('ko', KO)).toBe(true)
    expect(outputMatchesLang('ja', JA)).toBe(true)
    expect(outputMatchesLang('zh-TW', ZH_TW)).toBe(true)
    expect(outputMatchesLang('zh-CN', ZH_TW)).toBe(true)
    expect(outputMatchesLang('en', EN)).toBe(true)
    expect(outputMatchesLang('de', DE)).toBe(true)
  })

  it('rejects Korean output for a Japanese request (the 2026-12-03 incident)', () => {
    expect(outputMatchesLang('ja', KO)).toBe(false)
  })

  it('rejects other script mismatches', () => {
    expect(outputMatchesLang('ko', JA)).toBe(false)
    expect(outputMatchesLang('ja', ZH_TW)).toBe(false)
    expect(outputMatchesLang('zh-TW', JA)).toBe(false)
    expect(outputMatchesLang('zh-TW', KO)).toBe(false)
    expect(outputMatchesLang('en', KO)).toBe(false)
    expect(outputMatchesLang('es', JA)).toBe(false)
    expect(outputMatchesLang('ko', EN)).toBe(false)
  })

  it('tolerates foreign proper nouns inside otherwise correct text', () => {
    expect(
      outputMatchesLang('ko', 'Din Tai Fung의 샤오롱바오는 육즙이 풍부하고 맛있다는 평이 많습니다.')
    ).toBe(true)
    expect(
      outputMatchesLang('en', 'The 小籠包 (xiaolongbao) is juicy and widely praised by visitors.')
    ).toBe(true)
    expect(outputMatchesLang('ja', '鼎泰豐の小籠包はとても美味しいと評判です。')).toBe(true)
  })

  it('returns true when there is nothing to judge', () => {
    expect(outputMatchesLang('ja', '')).toBe(true)
    expect(outputMatchesLang('en', '8.5 / 10 ★★★')).toBe(true)
  })
})

describe('collectSummaryText', () => {
  it('joins aspect summaries and ignores keywords', () => {
    const text = collectSummaryText({
      aspects: [
        { aspect: 'food', summary: 'Great food.', keywords: ['샤오롱바오'] },
        { aspect: 'service', summary: 'Friendly staff.' }
      ]
    })
    expect(text).toBe('Great food. Friendly staff.')
  })

  it('handles missing or malformed aspects', () => {
    expect(collectSummaryText({})).toBe('')
    expect(collectSummaryText({ aspects: 'oops' })).toBe('')
    expect(collectSummaryText({ aspects: [null, { summary: 3 }, { summary: 'ok' }] })).toBe('ok')
  })
})
