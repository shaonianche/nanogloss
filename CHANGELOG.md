# Changelog

Notable changes to NanoGloss. The format follows [Keep a Changelog](https://keepachangelog.com/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.1] - 2026-12-21

The changes that follow the 0.1.0 release. The bubble's download and retry buttons were fixed
for real clicks and key presses, but that fix has not yet been checked with a real pointer on a
desktop Chrome.

### Added

- Adaptive bubble width scaled to selection length (with a wider floor for selections containing code blocks).
- Placeholder protection during translation for inline code (`<code>`, `<kbd>`, `<samp>`, `<var>`), `translate="no"` / `.notranslate`, math elements, URLs, and template variables, with automatic unmasked fallback.
- Download progress and streaming partial output in the Settings translation playground.
- Automated Chrome Web Store submission job in `.github/workflows/release.yml` gated by the `chrome-web-store` environment.

### Changed

- Improved CJK prose line-breaking, punctuation spacing, and inline code spacing in the bubble.
- Moved the English i18n fallback catalog to Vitest setup so production bundles rely on `chrome.i18n` directly (~25 kB smaller content script and shared chunk).
- Updated third-party notices for HeroUI 3.2.7 (Apache-2.0) and current production dependency versions.

### Fixed

- Preserved inline `<code>` wrapped in inline elements (`<a>`, `<span>`, `<strong>`) and table cells (`<td>`, `<th>`) instead of dropping it as block code.
- Scoped cached translator leases per caller so dismissing the bubble or completing one language-pack download does not destroy another caller's active translator; forwarded download progress to concurrent callers and guarded error eviction by entry identity.
- Prevented `LanguageDetector.create()` from caching a permanently pending promise when downloadable without user activation, and cleared detection timeout timers on completion.
- Reverted the bubble's shadow root to `open`: React Aria's shadow-DOM support reads the root off the event target, and a closed root hides it, so the press on "Download language pack" and "Try again" went to the host element instead of the button. Not yet rechecked with a real pointer on a desktop Chrome.
- Hardened selection gestures: required trusted pointer/keyboard events, ignored non-primary `mouseup` buttons, cancelled gestures on `dragstart`/`blur`/`pointercancel`/`visibilitychange`, recovered from transient shadow-root creation errors, and capped runaway selections.
- Prevented language-pack list flicker during background refreshes, skipped redundant `prepare()` calls for already-ready packs, probed only the active target language on the welcome page, and added missing `aria-label` on the download progress bar.

## [0.1.0] - 2026-11-22

First release.

### Added

- Selection bubble that translates the selected text on the device with Chrome's built-in
  Translator API, streams the result, and keeps code blocks verbatim.
- Trigger modes: translate on every selection, or on demand by holding Alt, by a long press, or
  both.
- Language packs: download on demand with progress in the bubble, and a list of ready packs on the
  settings page.
- Settings page with source and target language, trigger options, theme, a translation playground,
  and a browser support check.
- Toolbar button that opens the settings page.
- Welcome page that opens once after installing: a practice page with a guided tour that checks
  the browser, sets the languages and downloads the language pack, and has the user try each
  trigger, showing how long Chrome's built-in model took for each translation.
- UI in English, Japanese, Simplified Chinese, and Traditional Chinese.
