import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { DEFAULT_SETTINGS, settingsItem, type NanoglossSettings } from "./storage"
import { useSettings } from "./use-settings"

describe("useSettings", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    fakeBrowser.reset()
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

  it("merges consecutive patches before re-render and follows external storage updates", async () => {
    let latest!: readonly [NanoglossSettings, (patch: Partial<NanoglossSettings>) => Promise<void>]

    function Harness({ initial }: { initial: NanoglossSettings }) {
      latest = useSettings(initial)
      return null
    }

    act(() => {
      root.render(createElement(Harness, { initial: DEFAULT_SETTINGS }))
    })

    await act(async () => {
      await Promise.all([
        latest[1]({ targetLanguage: "ja" }),
        latest[1]({ theme: "dark" }),
      ])
    })

    expect(latest[0]).toMatchObject({ targetLanguage: "ja", theme: "dark" })
    expect(await settingsItem.getValue()).toMatchObject({ targetLanguage: "ja", theme: "dark" })

    await act(async () => {
      await settingsItem.setValue({ ...latest[0], triggerMode: "auto" })
    })
    expect(latest[0].triggerMode).toBe("auto")
  })
})
