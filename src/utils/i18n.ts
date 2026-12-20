import { browser } from "#imports"
import type enMessages from "../../public/_locales/en/messages.json"

export type MessageKey = keyof typeof enMessages

type FallbackFormatter = (key: MessageKey, substitutions?: string | string[]) => string

let fallbackFormatter: FallbackFormatter | null = null

/**
 * Installs a fallback formatter for environments where `browser.i18n.getMessage` is unavailable
 * (Vitest). Production Chrome builds rely on Chrome's native `i18n` API and `default_locale: "en"`,
 * keeping the 32 KB English catalog out of every content script and shared chunk.
 */
export function setFallbackMessageFormatter(formatter: FallbackFormatter | null): void {
  fallbackFormatter = formatter
}

/**
 * Looks up a localized UI message via Chrome's `i18n` API, falling back to a test-installed
 * English catalog formatter when running outside an extension context.
 */
export function t(key: MessageKey, substitutions?: string | string[]): string {
  try {
    const localized = browser.i18n?.getMessage(key, substitutions)
    if (localized) {
      return localized
    }
  }
  catch {
    // `fakeBrowser.i18n.getMessage` throws in Vitest unless explicitly mocked.
  }

  return fallbackFormatter ? fallbackFormatter(key, substitutions) : key
}

/**
 * Returns the browser's active UI locale as a BCP-47 tag (e.g. `en`, `zh-CN`),
 * falling back to `navigator.language` or `"en"`.
 */
export function getUiLocale(): string {
  try {
    const locale = browser.i18n?.getUILanguage()
    if (locale) {
      return locale.replace(/_/g, "-")
    }
  }
  catch {
    // `fakeBrowser.i18n.getUILanguage` throws in Vitest unless explicitly mocked.
  }

  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language
  }
  return "en"
}
