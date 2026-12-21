# AGENTS.md

## Notes

- `pnpm build` produces the loadable extension in `.output/chrome-mv3`
  (load it via `chrome://extensions` → developer mode → "Load unpacked").
- `pnpm zip` produces the Chrome Web Store archive in `.output/`.
- `pnpm type-check` runs `tsc --noEmit`.
- `pnpm lint` runs oxlint (`.oxlintrc.json`); warnings fail it, as they do in CI.
- `pnpm test` runs Vitest (jsdom) over `src/**/*.test.ts`; `pnpm test:coverage` adds a coverage table.
- Pushing a `v<version>` tag that matches `package.json` runs `.github/workflows/release.yml`, which
  attaches the `pnpm zip` archive to a GitHub release and submits the same archive to the Chrome
  Web Store through the approval-gated `chrome-web-store` environment.
- Chrome 138+ on desktop is required — the Translator API is Chrome-only.

## Design

HeroUI v3 is the component and design system: https://heroui.com/ (`@heroui/react` for the
components, `@heroui/styles` for their CSS and tokens). Do not build your own UI primitives — use
its components, their variants and their tokens.

- Reach for an existing component first: `Button`, `Card`, `Chip`, `Alert`, `Select`, `Input`,
  `NumberField`, `ProgressBar`, `Spinner`, `ScrollShadow`, `Separator`, `Switch`, `Typography`,
  `Label`, `Description`, `ListBox`. Local components exist to compose those into feature UI
  (`SelectionBubble`, `PackRow`, `CheckRow`), never to re-implement one.
- Text uses the system's default font: `--font-sans` is `system-ui, sans-serif`, set in
  `src/assets/styles/heroui.css`. Do not name specific font families or load web fonts.
- Style with HeroUI tokens (`bg-default`, `text-muted`, `border-border`, `bg-separator`, …), not
  hardcoded palette colors (`neutral-100`, `neutral-800`, …) — the tokens carry the theme.
- Import per component, never the bundle: `src/assets/styles/heroui.css` is the shared foundation,
  and each entrypoint adds only the component CSS it renders, e.g.
  `@import "@heroui/styles/components/card.css" layer(components);`. `@import "@heroui/styles"` would
  pull in all 85 components: ~446 kB of CSS in the content script instead of ~60 kB. Keep the
  `layer(...)` on every HeroUI import: unlayered component CSS beats Tailwind's `utilities` layer, so
  a `className` override such as `text-xl` on a `Typography.Heading` would silently do nothing.
- The in-page bubble lives in a shadow root, so it may only use components that render in place.
  Anything built on React Aria portals (`Select`, `Popover`, `Tooltip`) mounts outside the shadow
  root and loses the styles; those belong to the options page.
- Component CSS lives in `node_modules/@heroui/styles/dist/components/` (85 files); component APIs
  in `node_modules/@heroui/react`.

## Development Rules

### Conversational Style

- Keep answers short and concise
- No emojis in commits, issues, PR comments, or code
- No fluff or cheerful filler text (e.g. "Thanks @user", not "Thanks so much @user!")
- Technical prose only, be direct
- Use concise, clear, simple language. Define unavoidable jargon before using it.
- Explain non-trivial designs and problems as: problem, concrete example or short trace, then
  solution. State why the solution is necessary and distinguish it from optional complexity.
- Prefer concrete behavior and small illustrations over abstract summaries, dense terminology,
  or unexplained lists of changes.
- When the user asks a question, answer it first before making edits or running implementation
  commands.
- When responding to user feedback or an analysis, explicitly say whether you agree or disagree
  before saying what you changed.

### Code Quality

- Read files in full before wide-ranging changes, before editing files you have not fully
  inspected, and when asked to investigate or audit. Do not rely on search snippets for broad
  changes.
- No `any` unless absolutely necessary.
- Inline single-line helpers that have only one call site.
- Check `node_modules` for external API types (`wxt`, `@heroui/react`); don't guess.
- No inline imports (`await import()`, `import("pkg").Type`, dynamic type imports). Top-level
  imports only.
- Never remove or downgrade code to fix type errors from outdated deps; upgrade the dep instead.
- Keep type syntax erasable: no `enum`, `namespace`/`module`, parameter properties, `import =`
  or `export =`. Use plain types, objects and explicit fields instead.
- Always ask before removing functionality or code that appears intentional.
- Do not preserve backward compatibility unless the user asks for it.
- Never hardcode values the options page owns: put them in `NanoglossSettings`
  (`src/utils/storage.ts`) with a default in `DEFAULT_SETTINGS`, so they stay configurable.
- Never edit generated output by hand: `.output/` (`pnpm build`, `pnpm zip`) and `.wxt/`
  (`wxt prepare`) are gitignored build products. Change `src/` or `wxt.config.ts`, then rebuild.

## Traps

- WXT resets the shadow host with `:host { all: initial !important }`, and an important rule beats
  a non-important inline style. Styling `ui.shadowHost` from the content script therefore does
  nothing: the host stays `position: static; display: inline` and the UI drops into the page's flow
  at the bottom of the document. Position `ui.uiContainer` instead — WXT's own `overlay` position
  styles an element inside the shadow root for the same reason.
- React Aria ignores shadow DOM by default, so HeroUI buttons inside the bubble do not react to a
  real click or key press (a scripted `element.click()` still works, which hides the problem in
  tests). The content script calls `enableShadowDOM()` from `react-stately/private/flags/flags`,
  and that flag alone is not enough: the bubble's shadow root must stay `open`. The flag's helpers
  read `event.target.shadowRoot`, `activeElement.shadowRoot` and `composedPath()[0]`, and a closed
  root hides the first two, so the press is attributed to the host and the button still does
  nothing — the case that shipped in 0.1.x and broke "Download language pack" and "Try again".
  The flag is also module state: `react-stately` in `package.json` must stay on the exact version
  `react-aria` depends on, or the import resolves to a second copy and the flag is set on the
  wrong one. Check both with a real pointer (`Input.dispatchMouseEvent`) after bumping HeroUI or
  WXT.
- A page scroll does not dismiss the bubble: it follows the selection, re-placed once per frame.
  Scroll events inside the shadow root never reach `window`, so the bubble's own scrolling cannot
  trigger that repositioning, and the listener needs no extra guard.
- `pnpm test:profile` (`scripts/test-profile.mjs`) is how to watch the extension run: it serves a test page on
  `127.0.0.1:8791`, starts Chrome with a dedicated profile (`nanogloss-test-profile` under the OS temp
  dir) and a CDP endpoint on `9222`, and loads `.output/chrome-mv3` through `Extensions.loadUnpacked`
  (Chrome 137+ dropped `--load-extension`). Cross-platform (Windows/macOS/Linux): Chrome is located
  automatically, or via `NANOGLOSS_CHROME`; `--fresh` wipes the profile, `--headless` runs display-less.
  Run `pnpm build` first, and rerun the script after a rebuild:
  restarting Chrome is what reloads the extension.
- That profile keeps its settings and language packs between runs, so a stored value can differ
  from `DEFAULT_SETTINGS` — `triggerMode: "manual"` with only `triggerAlt` on means a selection made
  without Alt is ignored by design, not broken.
- HeroUI switches themes through `data-theme`, not `prefers-color-scheme` — its dark variables live
  under `[data-theme="dark"]`. Both surfaces set it from the `theme` setting: the options page in
  `main.tsx`, the bubble on its container each time it mounts (so a change shows on the next
  bubble, not the open one). Prefer tokens over `dark:` classes so a surface has only one theme
  mechanism.
- The bubble mounts inside a closed shadow root and only reacts to trusted pointer and keyboard
  events (`event.isTrusted`), so drive it from CDP with real input (`Input.dispatchMouseEvent` /
  `Input.dispatchKeyEvent`, holding Alt when in manual mode with `triggerAlt` on). Scroll the
  target into view and let the scroll settle first: the bubble is placed from the selection's box
  at that moment, and it is created by the first trigger.
- The welcome page (`src/entrypoints/welcome/`, opened once after installing) runs the content
  script's own `startSelectionTranslator` over its practice text, because content scripts do not
  run on extension pages. It passes the bubble's stylesheet in (`content/style.css?inline`), since
  WXT only fetches it for the content script entrypoint. A change to the gestures or the bubble
  therefore shows up there too; walk the tour after one. Open it at
  `chrome-extension://<id>/welcome.html`, or from "Welcome tour" in the settings page header.
- HeroUI has no tour component, and its Popover cannot be one: modal, it blocks the page the user
  is asked to try things on; non-modal, it closes on scroll. `welcome/tour.tsx` places a `Card`
  itself, in page coordinates, and dims the page with a shadow so nothing loses pointer events.
- A press on a HeroUI button never reaches `document` (React Aria stops it), so the bubble's
  dismiss-on-outside-press does not fire for one. A page that hosts the bubble next to its own
  buttons calls the function `startSelectionTranslator` returns.
