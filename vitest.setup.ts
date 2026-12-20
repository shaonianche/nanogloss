import enMessages from "./public/_locales/en/messages.json"
import { setFallbackMessageFormatter, type MessageKey } from "./src/utils/i18n"

interface RawMessageEntry {
  message: string
  placeholders?: Record<string, { content: string }>
}

const FALLBACK_MESSAGES = enMessages as Record<MessageKey, RawMessageEntry>

/**
 * Formats an entry from the English messages catalog using Chrome's `$PLACEHOLDER$` / `$1` rules.
 * Registered only in Vitest so production bundles do not carry the 32 KB catalog at runtime.
 */
function formatFallbackMessage(key: MessageKey, substitutions?: string | string[]): string {
  const entry = FALLBACK_MESSAGES[key]
  const values = substitutions === undefined
    ? []
    : Array.isArray(substitutions) ? substitutions : [substitutions]

  let text = entry.message
  if (entry.placeholders) {
    for (const [name, spec] of Object.entries(entry.placeholders)) {
      const replacement = spec.content.replace(/\$(\d+)/g, (_, index: string) => values[Number(index) - 1] ?? "")
      text = text.replace(new RegExp(`\\$${name}\\$`, "gi"), () => replacement)
    }
  }
  return text.replace(/\$(\d+)/g, (_, index: string) => values[Number(index) - 1] ?? "")
}

setFallbackMessageFormatter(formatFallbackMessage)
