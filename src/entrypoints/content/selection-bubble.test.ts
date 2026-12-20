import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BubbleSnapshot, SelectionTranslationController } from "@/utils/translation-controller"
import { BUBBLE_CODE_MIN_WIDTH, BUBBLE_MAX_WIDTH, BUBBLE_MIN_WIDTH, bubbleWidthFor, SelectionBubble } from "./selection-bubble"

describe("bubbleWidthFor", () => {
  it("uses the minimum width for very short selections", () => {
    expect(bubbleWidthFor([{ kind: "text", text: "Hello" }])).toBe(BUBBLE_MIN_WIDTH)
    expect(bubbleWidthFor([{ kind: "text", text: "翻译测试" }])).toBe(BUBBLE_MIN_WIDTH)
  })

  it("uses the maximum width for long selections", () => {
    const longLatin = "A".repeat(220)
    const longCjk = "测".repeat(110)
    expect(bubbleWidthFor([{ kind: "text", text: longLatin }])).toBe(BUBBLE_MAX_WIDTH)
    expect(bubbleWidthFor([{ kind: "text", text: longCjk }])).toBe(BUBBLE_MAX_WIDTH)
  })

  it("scales smoothly between minimum and maximum for medium selections", () => {
    const shortPhrase = bubbleWidthFor([{ kind: "text", text: "Machine translation has improved." }])
    const longerSentence = bubbleWidthFor([{ kind: "text", text: "Machine translation has improved dramatically over the last decade, especially for technical writing." }])

    expect(shortPhrase).toBeGreaterThan(BUBBLE_MIN_WIDTH)
    expect(shortPhrase).toBeLessThan(longerSentence)
    expect(longerSentence).toBeLessThan(BUBBLE_MAX_WIDTH)
  })

  it("weights CJK characters as twice Latin characters", () => {
    const latin = bubbleWidthFor([{ kind: "text", text: "a".repeat(80) }])
    const cjk = bubbleWidthFor([{ kind: "text", text: "中".repeat(40) }])
    expect(cjk).toBe(latin)
  })

  it("applies the code floor when a selection includes a code block", () => {
    expect(bubbleWidthFor([
      { kind: "text", text: "Run" },
      { kind: "code", text: "pnpm test" },
    ])).toBe(BUBBLE_CODE_MIN_WIDTH)
  })
})

function createStubController(initial: BubbleSnapshot) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const translate = vi.fn<() => void>()

  const controller: SelectionTranslationController = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    select: async () => true,
    translate,
    cancel: () => {},
    releaseTranslators: async () => {},
  }

  return {
    controller,
    translate,
    emit(next: BubbleSnapshot) {
      snapshot = next
      for (const listener of listeners) {
        listener()
      }
    },
  }
}

describe("SelectionBubble", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    })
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

  it("renders checking, downloading, translating, done, code-only, and error states", () => {
    const stub = createStubController({
      segments: [
        { kind: "text", text: "Run " },
        { kind: "inline-code", text: "pnpm test" },
      ],
      text: "Run pnpm test",
      sourceLanguage: "en",
      targetLanguage: "zh",
      state: { status: "checking" },
    })
    const onDismiss = vi.fn<() => void>()

    act(() => {
      root.render(createElement(SelectionBubble, { controller: stub.controller, onDismiss }))
    })
    expect(container.textContent).toContain("Checking")

    act(() => {
      stub.emit({ ...stub.controller.getSnapshot(), state: { status: "downloading", percent: 42 } })
    })
    expect(container.textContent).toContain("42%")

    act(() => {
      stub.emit({
        ...stub.controller.getSnapshot(),
        state: {
          status: "translating",
          partial: "运行 pnpm test",
          runs: [{ kind: "text", text: "运行 " }, { kind: "inline-code", text: "pnpm test" }],
        },
      })
    })
    expect(container.textContent).toContain("运行 pnpm test")

    act(() => {
      stub.emit({
        ...stub.controller.getSnapshot(),
        state: {
          status: "done",
          translation: "运行 pnpm test。",
          runs: [
            { kind: "text", text: "运行 " },
            { kind: "inline-code", text: "pnpm test" },
            { kind: "text", text: "。" },
          ],
        },
      })
    })
    expect(container.querySelectorAll("code").length).toBeGreaterThanOrEqual(2)
    expect(container.textContent).toContain("运行 pnpm test。")

    act(() => {
      stub.emit({ ...stub.controller.getSnapshot(), state: { status: "code-only" } })
    })
    expect(container.textContent).toContain("only code")

    act(() => {
      stub.emit({
        ...stub.controller.getSnapshot(),
        state: { status: "error", reason: "needs-user-gesture", message: "Click to download" },
      })
    })
    expect(container.textContent).toContain("Click to download")
    expect(container.querySelector("button")?.textContent).toContain("Download")

    act(() => {
      stub.emit({
        ...stub.controller.getSnapshot(),
        state: { status: "error", reason: "failed", message: "Network error" },
      })
    })
    expect(container.textContent).toContain("Network error")
    expect(container.querySelector("button")?.textContent).toContain("Try again")

    act(() => {
      container.firstElementChild?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it("keeps inline-code segments separated by a newline in distinct preview paragraphs", () => {
    const stub = createStubController({
      segments: [
        { kind: "inline-code", text: "first()" },
        { kind: "text", text: "\n" },
        { kind: "inline-code", text: "second()" },
      ],
      text: "first()\nsecond()",
      sourceLanguage: "en",
      targetLanguage: "zh",
      state: { status: "done", translation: "first()\nsecond()", runs: [{ kind: "text", text: "first()\nsecond()" }] },
    })

    act(() => {
      root.render(createElement(SelectionBubble, { controller: stub.controller, onDismiss: () => {} }))
    })

    const previewParagraphs = container.querySelectorAll("[aria-label='Selected text'] p")
    expect(previewParagraphs).toHaveLength(2)
    expect(previewParagraphs[0]?.textContent).toBe("first()")
    expect(previewParagraphs[1]?.textContent).toBe("second()")
  })
})
