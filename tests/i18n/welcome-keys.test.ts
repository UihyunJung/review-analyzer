import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const I18N_DIR = join(__dirname, '../../src/i18n')
const WELCOME_KEYS = [
  'welcomeTitle',
  'welcomeTryButton',
  'welcomeTryHint',
  'welcomeTryNoCharge',
  'welcomeFreeNote',
  'welcomeCookieNote'
]
const localeFiles = readdirSync(I18N_DIR).filter((f) => f.endsWith('.json'))

describe('welcome page i18n keys', () => {
  it('covers all 10 supported languages', () => {
    expect(localeFiles).toHaveLength(10)
  })

  it.each(localeFiles)('%s has every welcome key as a non-empty string', (file) => {
    const messages = JSON.parse(readFileSync(join(I18N_DIR, file), 'utf8')) as Record<
      string,
      unknown
    >
    for (const key of WELCOME_KEYS) {
      expect(typeof messages[key], `${file}: ${key}`).toBe('string')
      expect((messages[key] as string).trim(), `${file}: ${key}`).not.toBe('')
    }
  })

  it.each(localeFiles)('%s keeps the {count} placeholder in welcomeFreeNote', (file) => {
    const messages = JSON.parse(readFileSync(join(I18N_DIR, file), 'utf8')) as Record<
      string,
      unknown
    >
    expect(messages.welcomeFreeNote).toContain('{count}')
  })
})
