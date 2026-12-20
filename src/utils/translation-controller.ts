import { t } from "./i18n"
import { getLanguageLabel, isSameLanguage, resolveLanguageCode, type SupportedLanguageCode } from "./languages"
import {
  prepareTranslationInput,
  restorePartialRuns,
  restoreTranslationRuns,
  runsToPlainText,
  translatableText,
  translationChunks,
  type SelectionSegment,
  type TranslationRun,
} from "./segments"
import { destroyTranslators, detectLanguage, getBuiltInTranslatorApi, getTranslator, streamTranslation, toTranslatorFailure, type TranslatorFailureReason } from "./translator"

export type TranslationState =
  /** Nothing requested yet: the controller's neutral state, before the first selection. */
  | { status: "idle" }
  | { status: "checking" }
  /** The language pack is being fetched (or already was): `percent` is 0…100. */
  | { status: "downloading", percent: number }
  /** The translation is arriving: `partial` is what the stream has produced so far. */
  | { status: "translating", partial: string, runs: TranslationRun[] }
  | { status: "done", translation: string, runs: TranslationRun[] }
  | { status: "error", reason: TranslatorFailureReason, message: string }
  /** The selection is code and nothing else: there is no prose to translate. */
  | { status: "code-only" }
  /**
   * The selection is already in a language the user reads (see `isSameLanguage`): nothing to
   * translate. The two states above describe the selection rather than a request, which is why
   * `select()` sets them instead of `run()` — and why the content script does not mount the
   * bubble for either. Surfaces that render in place (the playground) show them as notes.
   */
  | { status: "same-language" }

export interface BubbleSnapshot {
  /** The selection in order, so the bubble can render code blocks as code. */
  segments: SelectionSegment[]
  /** The translatable part of the selection, derived from `segments` when it is selected. */
  text: string
  sourceLanguage: SupportedLanguageCode | null
  targetLanguage: SupportedLanguageCode
  state: TranslationState
}

export interface SelectionTranslationController {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => BubbleSnapshot
  /**
   * Gate and arm a new selection: resolves an `auto` source language up front, then answers
   * whether the selection is worth showing. `false` means either a same-language selection
   * (the state says `same-language`) or that a newer selection superseded this one while the
   * detector was running. On `true` the translation is already in flight.
   */
  select: (selection: {
    segments: SelectionSegment[]
    /** `null` asks the built-in language detector. */
    sourceLanguage: SupportedLanguageCode | null
    /** What the page declares, used when the detector cannot place the selection. */
    documentLanguage: SupportedLanguageCode | null
    targetLanguage: SupportedLanguageCode
  }) => Promise<boolean>
  /** Start (or restart) the translation for the current selection. */
  translate: () => void
  /** Hide the bubble and drop any in-flight result. */
  cancel: () => void
  /** Release translator instances acquired by this controller. */
  releaseTranslators: () => Promise<void>
}

const TRANSLATION_CACHE_LIMIT = 200
const translationCache = new Map<string, TranslationRun[]>()
const chunkCache = new Map<string, string>()

function cacheKey(text: string, sourceLanguage: string, targetLanguage: string) {
  return `${sourceLanguage}->${targetLanguage}\n${text}`
}

function cacheGet<T>(map: Map<string, T>, key: string): T | undefined {
  const cached = map.get(key)
  if (cached !== undefined) {
    // Refresh recency so re-selecting the same text stays cheap.
    map.delete(key)
    map.set(key, cached)
  }
  return cached
}

function cacheSet<T>(map: Map<string, T>, key: string, value: T) {
  map.set(key, value)
  while (map.size > TRANSLATION_CACHE_LIMIT) {
    const oldest = map.keys().next().value
    if (oldest === undefined) {
      break
    }
    map.delete(oldest)
  }
}

export function createSelectionTranslationController(): SelectionTranslationController {
  let snapshot: BubbleSnapshot = {
    segments: [],
    text: "",
    sourceLanguage: null,
    targetLanguage: "en",
    state: { status: "idle" },
  }
  const listeners = new Set<() => void>()
  const translatorOwner = {}
  let requestId = 0
  /** Cancels the translation in flight, so the browser stops working on a result nobody reads. */
  let inFlight: AbortController | null = null

  function abortInFlight() {
    inFlight?.abort()
    inFlight = null
  }

  function set(next: Partial<BubbleSnapshot>) {
    snapshot = { ...snapshot, ...next }
    for (const listener of listeners) {
      listener()
    }
  }

  function fail(reason: TranslatorFailureReason, message: string) {
    set({ state: { status: "error", reason, message } })
  }

  async function run() {
    const id = ++requestId
    const isStale = () => requestId !== id
    const { segments, text, sourceLanguage, targetLanguage } = snapshot

    if (!text) {
      return
    }

    // select() resolves `auto` before arming, so a missing source here means neither the
    // detector nor the page could place the selection.
    if (!sourceLanguage) {
      fail("unknown-source", t("errorUnknownSource"))
      return
    }

    const api = getBuiltInTranslatorApi()
    if (!api) {
      fail("unsupported-pair", t("errorTranslatorApiMissing"))
      return
    }

    const prepared = prepareTranslationInput(segments)
    const key = cacheKey(
      `${prepared.maskedText}\u0000${prepared.placeholders.map(p => `${p.kind}:${p.text}`).join("\u0001")}`,
      sourceLanguage,
      targetLanguage,
    )
    const cached = cacheGet(translationCache, key)
    if (cached !== undefined) {
      set({ state: { status: "done", translation: runsToPlainText(cached), runs: cached } })
      return
    }

    // A superseded request is dropped, not finished: the browser translates sequentially, so a
    // translation nobody will read only delays the one that replaced it.
    abortInFlight()
    const abort = new AbortController()
    inFlight = abort
    let needsDownload = false

    async function translateChunked(
      translator: Translator,
      input: string,
      onPartial: (joined: string) => void,
    ): Promise<string | null> {
      const chunks = translationChunks(input)
      const parts: string[] = []

      for (const chunk of chunks) {
        const chunkKey = cacheKey(chunk, sourceLanguage!, targetLanguage)
        const cachedChunk = cacheGet(chunkCache, chunkKey)
        if (cachedChunk !== undefined) {
          parts.push(cachedChunk)
          onPartial(parts.join("\n\n"))
          continue
        }

        let piece = ""
        for await (const delta of streamTranslation(translator, chunk, abort.signal)) {
          if (isStale()) {
            return null
          }
          piece += delta
          onPartial([...parts, piece].join("\n\n"))
        }

        cacheSet(chunkCache, chunkKey, piece)
        parts.push(piece)
      }

      if (isStale()) {
        return null
      }
      return parts.join("\n\n")
    }

    try {
      set({ state: { status: "checking" } })
      const availability = await api.availability({ sourceLanguage, targetLanguage })
      if (isStale()) {
        return
      }

      if (availability === "unavailable") {
        fail("unsupported-pair", t("errorUnsupportedPair", [getLanguageLabel(sourceLanguage), getLanguageLabel(targetLanguage)]))
        return
      }

      needsDownload = availability === "downloadable" || availability === "downloading"
      set({ state: needsDownload ? { status: "downloading", percent: 0 } : { status: "translating", partial: "", runs: [] } })

      // The Chrome docs ask for a user activation before `create()`, and for good reason: a
      // document without one cannot start a language-pack download, and a `create()` that has
      // to wait for a download it cannot start stays pending instead of rejecting (verified
      // with the detector, which hangs the same way). Ask for the click up front, so the bubble
      // offers its "Download language pack" button instead of waiting on nothing.
      const hasUserActivation = navigator.userActivation?.isActive ?? true
      if (needsDownload && !hasUserActivation) {
        fail("needs-user-gesture", t("errorNeedsUserGesture"))
        return
      }

      const translator = await getTranslator({
        sourceLanguage,
        targetLanguage,
        owner: translatorOwner,
        onDownloadProgress: (percent) => {
          if (!isStale()) {
            set({ state: { status: "downloading", percent } })
          }
        },
      })
      if (isStale()) {
        return
      }

      set({ state: { status: "translating", partial: "", runs: [] } })

      const rawTranslation = await translateChunked(translator, prepared.maskedText, (partial) => {
        const runs = restorePartialRuns(partial, prepared.placeholders)
        set({ state: { status: "translating", partial: runsToPlainText(runs), runs } })
      })
      if (rawTranslation === null || isStale()) {
        return
      }

      let runs = restoreTranslationRuns(rawTranslation, prepared.placeholders)
      if (runs === null) {
        // A placeholder was dropped or altered by the model: fall back to translating the
        // unmasked plain text so raw markers never leak to the user.
        const fallbackText = await translateChunked(translator, prepared.plainText, (partial) => {
          const fallbackRuns: TranslationRun[] = partial === "" ? [] : [{ kind: "text", text: partial }]
          set({ state: { status: "translating", partial, runs: fallbackRuns } })
        })
        if (fallbackText === null || isStale()) {
          return
        }
        runs = fallbackText === "" ? [] : [{ kind: "text", text: fallbackText }]
      }

      const translation = runsToPlainText(runs)
      cacheSet(translationCache, key, runs)
      set({ state: { status: "done", translation, runs } })
    }
    catch (error) {
      if (isStale()) {
        return
      }
      const failure = toTranslatorFailure(error, needsDownload)
      fail(failure.reason, failure.message)
    }
    finally {
      if (inFlight === abort) {
        inFlight = null
      }
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    async select({ segments, sourceLanguage: configured, documentLanguage, targetLanguage }) {
      const id = ++requestId
      abortInFlight()
      const text = translatableText(segments)

      set({
        segments,
        text,
        sourceLanguage: configured,
        targetLanguage,
        // Code is never translated, so a selection made of code has nothing to ask for: the
        // bubble renders the code block and says why there is no translation.
        state: text ? { status: "checking" } : { status: "code-only" },
      })

      // `null` means "unknown": ask the built-in language detector, which reads the selection
      // rather than the page — a page that declares English can still quote German. The page's
      // own language is only the fallback, for selections the detector cannot place at all.
      let sourceLanguage = configured
      if (!sourceLanguage && text) {
        sourceLanguage = resolveLanguageCode(await detectLanguage(text)) ?? documentLanguage
        if (requestId !== id) {
          return false
        }
        set({ sourceLanguage })
      }

      // Already in a language the user reads: there is nothing to translate.
      if (sourceLanguage && isSameLanguage(sourceLanguage, targetLanguage)) {
        set({ state: { status: "same-language" } })
        return false
      }

      if (text) {
        void run()
      }
      return true
    },
    translate() {
      void run()
    },
    cancel() {
      requestId++
      abortInFlight()
      set({ segments: [], text: "", state: { status: "idle" } })
    },
    releaseTranslators() {
      return destroyTranslators(translatorOwner)
    },
  }
}
