import { afterEach, describe, expect, it, vi } from "vitest"
import { getBrowserSupport } from "./browser-support"

function defineNavigatorProp(key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(navigator, key)
  Object.defineProperty(navigator, key, { value, configurable: true })
  return () => {
    if (original) {
      Object.defineProperty(navigator, key, original)
    }
    else {
      Reflect.deleteProperty(navigator, key)
    }
  }
}

describe("getBrowserSupport", () => {
  const restorers: Array<() => void> = []

  afterEach(() => {
    while (restorers.length > 0) {
      restorers.pop()?.()
    }
    vi.unstubAllGlobals()
  })

  it("reads Chromium version and desktop flag from userAgentData when available", () => {
    vi.stubGlobal("Translator", {})
    vi.stubGlobal("LanguageDetector", {})
    restorers.push(defineNavigatorProp("userAgentData", {
      brands: [{ brand: "Google Chrome", version: "142" }],
      mobile: false,
    }))

    expect(getBrowserSupport()).toEqual({
      translator: true,
      languageDetector: true,
      chromiumVersion: 142,
      desktop: true,
      supported: true,
    })
  })

  it("falls back to navigator.userAgent and marks unsupported when Translator is absent", () => {
    vi.stubGlobal("Translator", undefined)
    vi.stubGlobal("LanguageDetector", undefined)
    restorers.push(defineNavigatorProp("userAgentData", undefined))
    restorers.push(defineNavigatorProp("userAgent", "Mozilla/5.0 (Linux; Android 14) Chrome/139.0.0.0 Mobile Safari/537.36"))

    expect(getBrowserSupport()).toEqual({
      translator: false,
      languageDetector: false,
      chromiumVersion: 139,
      desktop: false,
      supported: false,
    })
  })
})
