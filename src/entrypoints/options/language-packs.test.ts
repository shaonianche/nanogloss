import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SupportedLanguageCode } from "@/utils/languages"
import { useLanguagePacks, type LanguagePacksState } from "./language-packs"

describe("useLanguagePacks", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    container = document.createElement("div")
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.unstubAllGlobals()
  })

  it("probes only the configured codes and preserves known statuses across refreshes", async () => {
    const availability = vi.fn<({ sourceLanguage, targetLanguage }: { sourceLanguage: string, targetLanguage: string }) => Promise<string>>(
      async ({ sourceLanguage, targetLanguage }) => (sourceLanguage === "ja" || targetLanguage === "ja" ? "available" : "downloadable"),
    )
    vi.stubGlobal("Translator", {
      availability,
      create: vi.fn<() => Promise<{ destroy: () => void }>>(async () => ({ destroy: () => {} })),
    })

    let state!: LanguagePacksState
    const codes: readonly SupportedLanguageCode[] = ["ja"]

    function Harness() {
      state = useLanguagePacks({ targetLanguage: "ja", selectedSourceLanguage: "auto", codes })
      return null
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    // Only probes en->ja and ja->en instead of all 50 non-English languages.
    expect(availability).toHaveBeenCalledTimes(2)
    expect(state.rows.ja?.status).toBe("available")

    // Re-running refresh keeps the known `available` status instead of flashing `checking`.
    const pendingResolvers: Array<(value: string) => void> = []
    availability.mockImplementation(() => new Promise<string>((resolve) => {
      pendingResolvers.push(resolve)
    }))

    let refreshPromise!: Promise<void>
    act(() => {
      refreshPromise = state.refresh()
    })
    expect(state.rows.ja?.status).toBe("available")

    await act(async () => {
      for (const resolve of pendingResolvers) {
        resolve("available")
      }
      await refreshPromise
    })
  })

  it("deduplicates concurrent prepare() calls for the same language", async () => {
    let finishCreate!: (translator: { destroy: () => void }) => void
    const create = vi.fn<() => Promise<{ destroy: () => void }>>(() => new Promise((resolve) => {
      finishCreate = resolve
    }))
    vi.stubGlobal("Translator", {
      availability: vi.fn<() => Promise<string>>(async () => "available"),
      create,
    })

    let state!: LanguagePacksState
    const codes: readonly SupportedLanguageCode[] = ["fr"]

    function Harness() {
      state = useLanguagePacks({ targetLanguage: "fr", selectedSourceLanguage: "auto", codes })
      return null
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    let first!: Promise<void>
    let second!: Promise<void>
    act(() => {
      first = state.prepare("fr")
      second = state.prepare("fr")
    })

    expect(create).toHaveBeenCalledTimes(1)

    await act(async () => {
      finishCreate({ destroy: () => {} })
      await Promise.all([first, second])
    })

    expect(state.rows.fr?.status).toBe("available")
  })
})
