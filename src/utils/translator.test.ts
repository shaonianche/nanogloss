import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { destroyTranslators, detectLanguage, getTranslator, toTranslatorFailure } from "./translator"

/**
 * `detectLanguage` is the part of the translator utilities that can be tested without Chrome:
 * it is a thin wrapper around the `LanguageDetector` global, and the behaviour worth pinning
 * down is what it does when that global is missing, slow or broken. Everything else in this
 * module talks to the real APIs and is verified in a real profile (`pnpm test:profile`).
 *
 * The module caches one detector for its whole lifetime, so these tests share a single stub and
 * drive the per-test behaviour through `availability` and the `detect` mock.
 */

const detect = vi.fn<(text: string) => Promise<Array<{ detectedLanguage: string, confidence: number }>>>()
const createDetector = vi.fn<() => Promise<{ detect: typeof detect }>>()
let availability: () => Promise<string> = async () => "available"

beforeEach(() => {
  detect.mockReset()
  createDetector.mockReset().mockResolvedValue({ detect })
  availability = async () => "available"
  vi.stubGlobal("LanguageDetector", {
    availability: () => availability(),
    create: () => createDetector(),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("detectLanguage", () => {
  it("skips creating a downloadable detector when user activation is inactive", async () => {
    availability = async () => "downloadable"
    const originalDescriptor = Object.getOwnPropertyDescriptor(navigator, "userActivation")
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true })
    try {
      await expect(detectLanguage("Hallo")).resolves.toBeNull()
      expect(createDetector).not.toHaveBeenCalled()
    }
    finally {
      if (originalDescriptor) {
        Object.defineProperty(navigator, "userActivation", originalDescriptor)
      }
      else {
        Reflect.deleteProperty(navigator, "userActivation")
      }
    }
  })

  it("returns null when the browser has no LanguageDetector", async () => {
    vi.stubGlobal("LanguageDetector", undefined)
    await expect(detectLanguage("Hallo")).resolves.toBeNull()
  })

  it("returns the detected language", async () => {
    detect.mockResolvedValue([{ detectedLanguage: "de", confidence: 0.9 }, { detectedLanguage: "nl", confidence: 0.1 }])
    await expect(detectLanguage("Hallo")).resolves.toBe("de")
  })

  /**
   * The detector ranks every language for any input, so a short selection still gets a "best"
   * language. Acting on it would translate from the wrong language, or skip the selection as
   * already being in the target language.
   */
  it("returns null when the best guess does not outweigh the others", async () => {
    detect.mockResolvedValue([{ detectedLanguage: "zh", confidence: 0.4 }, { detectedLanguage: "ja", confidence: 0.35 }])
    await expect(detectLanguage("東京")).resolves.toBeNull()
  })

  it("returns null when detection is unavailable", async () => {
    availability = async () => "unavailable"
    await expect(detectLanguage("Hallo")).resolves.toBeNull()
    expect(detect).not.toHaveBeenCalled()
  })

  /**
   * Chrome can leave the detector's first `create()` pending while its model still has to be
   * downloaded, and the document cannot start that download without a user gesture — verified
   * in a real profile, where `create()` neither resolved nor rejected within 8 s. Detection runs
   * before the bubble mounts, so the wait is capped; a `detect()` that never answers looks the
   * same from here and must time out the same way.
   */
  it("gives up when the detector does not answer in time", async () => {
    detect.mockImplementation(() => new Promise(() => {}))
    await expect(detectLanguage("Hallo", 50)).resolves.toBeNull()
  })
})
describe("destroyTranslators", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /**
   * The bubble releases its translators on every dismissal, and any click on the page dismisses
   * it — also while a language pack is downloading. Destroying a translator before Chrome marks
   * its pair `available` leaves the pack on disk but reported as `downloadable` for good.
   */
  it("keeps a translator alive until its language pack has settled", async () => {
    vi.useFakeTimers()
    const destroy = vi.fn<() => void>()
    let pairAvailability = "downloading"
    vi.stubGlobal("Translator", {
      availability: async () => pairAvailability,
      create: async () => ({ destroy }),
    })

    await getTranslator({ sourceLanguage: "de", targetLanguage: "en" })
    const destroyed = destroyTranslators()

    await vi.advanceTimersByTimeAsync(2000)
    expect(destroy).not.toHaveBeenCalled()

    pairAvailability = "available"
    await vi.advanceTimersByTimeAsync(400)
    await destroyed
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  it("releases only the calling owner's translators without disturbing other owners", async () => {
    const destroyJa = vi.fn<() => void>()
    const destroyFr = vi.fn<() => void>()
    vi.stubGlobal("Translator", {
      availability: async () => "available",
      create: async ({ targetLanguage }: { targetLanguage: string }) => ({
        destroy: targetLanguage === "ja" ? destroyJa : destroyFr,
      }),
    })

    const ownerJa = {}
    const ownerFr = {}
    await getTranslator({ sourceLanguage: "en", targetLanguage: "ja", owner: ownerJa })
    await getTranslator({ sourceLanguage: "en", targetLanguage: "fr", owner: ownerFr })

    await destroyTranslators(ownerJa)
    expect(destroyJa).toHaveBeenCalledTimes(1)
    expect(destroyFr).not.toHaveBeenCalled()

    await destroyTranslators(ownerFr)
    expect(destroyFr).toHaveBeenCalledTimes(1)
  })

  it("keeps a shared pair alive until every owner releases it", async () => {
    const destroy = vi.fn<() => void>()
    const create = vi.fn<() => Promise<{ destroy: () => void }>>(async () => ({ destroy }))
    vi.stubGlobal("Translator", {
      availability: async () => "available",
      create,
    })

    const ownerA = {}
    const ownerB = {}
    await getTranslator({ sourceLanguage: "en", targetLanguage: "es", owner: ownerA })
    await getTranslator({ sourceLanguage: "en", targetLanguage: "es", owner: ownerB })
    expect(create).toHaveBeenCalledTimes(1)

    await destroyTranslators(ownerA)
    expect(destroy).not.toHaveBeenCalled()

    await destroyTranslators(ownerB)
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  it("forwards download progress to concurrent callers sharing an in-flight download", async () => {
    let emitProgress!: (event: { loaded: number, total: number }) => void
    let finishCreate!: (translator: { destroy: () => void }) => void
    type CreateOptions = { monitor?: (m: { addEventListener: (name: string, fn: (event: { loaded: number, total: number }) => void) => void }) => void }
    const create = vi.fn<(options: CreateOptions) => Promise<{ destroy: () => void }>>(({ monitor }) => {
      monitor?.({
        addEventListener: (_name, fn) => {
          emitProgress = fn
        },
      })
      return new Promise<{ destroy: () => void }>((resolve) => {
        finishCreate = resolve
      })
    })
    vi.stubGlobal("Translator", {
      availability: async () => "available",
      create,
    })

    const ownerA = {}
    const ownerB = {}
    const progressA: number[] = []
    const progressB: number[] = []

    const first = getTranslator({ sourceLanguage: "en", targetLanguage: "ko", owner: ownerA, onDownloadProgress: p => progressA.push(p) })
    emitProgress({ loaded: 40, total: 100 })

    const second = getTranslator({ sourceLanguage: "en", targetLanguage: "ko", owner: ownerB, onDownloadProgress: p => progressB.push(p) })
    emitProgress({ loaded: 80, total: 100 })

    finishCreate({ destroy: () => {} })
    await Promise.all([first, second])

    expect(create).toHaveBeenCalledTimes(1)
    expect(progressA).toEqual([40, 80])
    expect(progressB).toEqual([40, 80])

    await destroyTranslators()
  })

  it("does not evict a newer cached translator when an older failed creation rejects late", async () => {
    let rejectFirst!: (error: Error) => void
    const secondTranslator = { destroy: vi.fn<() => void>() }
    const create = vi.fn<() => Promise<{ destroy: () => void }>>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectFirst = reject
      }))
      .mockResolvedValueOnce(secondTranslator)

    vi.stubGlobal("Translator", {
      availability: async () => "available",
      create,
    })

    const ownerA = {}
    const ownerB = {}
    const first = getTranslator({ sourceLanguage: "en", targetLanguage: "it", owner: ownerA })
    // Detach the first attempt before it rejects, then start a second attempt for the same pair.
    const releasedFirst = destroyTranslators(ownerA)
    const second = await getTranslator({ sourceLanguage: "en", targetLanguage: "it", owner: ownerB })

    rejectFirst(new Error("aborted"))
    await expect(first).rejects.toThrow("aborted")
    await releasedFirst

    // The second entry must still be cached and returned without calling create() a third time.
    const third = await getTranslator({ sourceLanguage: "en", targetLanguage: "it", owner: ownerB })
    expect(third).toBe(second)
    expect(create).toHaveBeenCalledTimes(2)

    await destroyTranslators(ownerB)
    expect(secondTranslator.destroy).toHaveBeenCalledTimes(1)
  })
})

describe("toTranslatorFailure", () => {
  it("asks for a click when Chrome refuses a download without a user gesture", () => {
    const failure = toTranslatorFailure(new DOMException("Requires a user gesture", "NotAllowedError"))
    expect(failure.reason).toBe("needs-user-gesture")
    // The UI's own wording, not Chrome's English error text.
    expect(failure.message).not.toContain("Requires a user gesture")
  })

  it("quotes Chrome's error text as a detail of a failure it has no message for", () => {
    const failure = toTranslatorFailure(new Error("Unable to create translator"))
    expect(failure).toEqual({ reason: "failed", message: "Chrome reported an error: Unable to create translator" })
  })

  it("says a retry is worth it when the failure interrupted a download", () => {
    const failure = toTranslatorFailure(new Error("Unable to create translator"), true)
    expect(failure.reason).toBe("failed")
    expect(failure.message).toContain("try again")
    expect(failure.message).toContain("Unable to create translator")
  })
})
