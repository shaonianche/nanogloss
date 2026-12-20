import type { SupportedLanguageCode } from "@/utils/languages"
import type { TranslatorAvailability } from "@/utils/translator"
import {
  Button,
  Chip,
  ProgressBar,
  Typography,
} from "@heroui/react"
import Check from "@gravity-ui/icons/Check"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { getUiLocale, t } from "@/utils/i18n"
import { getLanguageLabel, resolveLanguageCode, SUPPORTED_LANGUAGE_CODES } from "@/utils/languages"
import { destroyTranslators, getLanguagePackAvailability, getTranslator, toTranslatorFailure } from "@/utils/translator"

type RowStatus = TranslatorAvailability | "checking" | "error"

interface RowState {
  status: RowStatus
  percent?: number
  message?: string
}

export interface LanguagePacksState {
  rows: Record<string, RowState>
  readyCodes: SupportedLanguageCode[]
  downloadingCodes: SupportedLanguageCode[]
  /** Packs whose download or availability check failed; each row offers a retry. */
  failedCodes: SupportedLanguageCode[]
  targetLanguage: SupportedLanguageCode
  configuredSource: SupportedLanguageCode | null
  announcement: string
  prepare: (code: SupportedLanguageCode) => Promise<void>
  refresh: (options?: { skip?: SupportedLanguageCode }) => Promise<void>
}

export interface UseLanguagePacksOptions {
  targetLanguage: SupportedLanguageCode
  selectedSourceLanguage: string
  /** Subset of language codes to probe; defaults to all supported languages. */
  codes?: readonly SupportedLanguageCode[]
}

export function useLanguagePacks({
  targetLanguage,
  selectedSourceLanguage,
  codes = SUPPORTED_LANGUAGE_CODES,
}: UseLanguagePacksOptions): LanguagePacksState {
  const [rows, setRows] = useState<Record<string, RowState>>({})

  const configuredSource = useMemo(() => {
    const configured = resolveLanguageCode(selectedSourceLanguage)
    return configured && configured !== targetLanguage ? configured : null
  }, [selectedSourceLanguage, targetLanguage])

  const [announcement, setAnnouncement] = useState("")

  const setRowUnlessDownloading = useCallback((key: string, state: RowState) => {
    setRows(previous => (previous[key]?.status === "downloading" ? previous : { ...previous, [key]: state }))
  }, [])

  const generationRef = useRef(0)
  const inFlightRef = useRef(new Set<SupportedLanguageCode>())

  /** Refreshes one row from Chrome, unless a generation bump made the answer stale. */
  const checkModel = useCallback(async (code: SupportedLanguageCode) => {
    const generation = generationRef.current
    try {
      const status = await getLanguagePackAvailability(code)
      if (generation !== generationRef.current) {
        return
      }
      setRowUnlessDownloading(code, { status })
    }
    catch (error) {
      if (generation !== generationRef.current) {
        return
      }
      setRowUnlessDownloading(code, { status: "error", message: toTranslatorFailure(error).message })
    }
  }, [setRowUnlessDownloading])

  const refresh = useCallback(async (options?: { skip?: SupportedLanguageCode }) => {
    const probedCodes = codes.filter(code => code !== options?.skip)
    setRows((previous) => {
      const next = { ...previous }
      for (const code of probedCodes) {
        if (code === "en") {
          next[code] = { status: "available" }
        } else if (next[code] === undefined) {
          // Keep already-known statuses in place while re-probing in the background so the
          // ready list and its count do not flash empty on every refresh.
          next[code] = { status: "checking" }
        }
      }
      return next
    })
    await Promise.all(probedCodes.map(code => checkModel(code)))
  }, [checkModel, codes])

  // The first read of Chrome's pack state: the rows are filled from an external system, which
  // is what an effect is for. The lint rule cannot see that `refresh` only sets state to mark
  // the rows as being checked.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void refresh()
  }, [refresh])

  const prepare = useCallback(async (code: SupportedLanguageCode) => {
    if (code === "en" || inFlightRef.current.has(code)) {
      return
    }
    inFlightRef.current.add(code)
    setRows(previous => ({ ...previous, [code]: { status: "downloading", percent: 0 } }))
    const owner = {}

    try {
      await getTranslator({
        sourceLanguage: "en",
        targetLanguage: code,
        owner,
        onDownloadProgress: (percent) => {
          setRows(previous => ({ ...previous, [code]: { status: "downloading", percent } }))
        },
      })
      // Waits for Chrome to mark this pair ready before releasing only this download's lease.
      await destroyTranslators(owner)
      generationRef.current += 1
      // Do not assume success — ask Chrome. The settle wait can time out, and the
      // availability probe is the only signal for whether the pack is really ready.
      const status = await getLanguagePackAvailability(code)
      setRows(previous => ({ ...previous, [code]: { status } }))
      const label = getLanguageLabel(code)
      if (status === "available") {
        setAnnouncement(t("packAnnouncementReady", label))
      } else {
        setAnnouncement(t("packAnnouncementDeferred", label))
      }
      void refresh({ skip: code })
    }
    catch (error) {
      await destroyTranslators(owner)
      const message = toTranslatorFailure(error, true).message
      setRows(previous => ({
        ...previous,
        [code]: { status: "error", message },
      }))
      setAnnouncement(t("packAnnouncementError", [getLanguageLabel(code), message]))
    }
    finally {
      inFlightRef.current.delete(code)
    }
  }, [refresh])

  const readyCodes = useMemo(() => {
    const locale = getUiLocale()
    return SUPPORTED_LANGUAGE_CODES.filter((code) => {
      return code === "en" || rows[code]?.status === "available"
    }).toSorted((a, b) => {
      if (a === targetLanguage) return -1
      if (b === targetLanguage) return 1
      if (a === configuredSource) return -1
      if (b === configuredSource) return 1
      return getLanguageLabel(a, locale).localeCompare(getLanguageLabel(b, locale), locale)
    })
  }, [rows, targetLanguage, configuredSource])

  const downloadingCodes = useMemo(() => {
    return SUPPORTED_LANGUAGE_CODES.filter(code => rows[code]?.status === "downloading")
  }, [rows])

  const failedCodes = useMemo(() => {
    return SUPPORTED_LANGUAGE_CODES.filter(code => rows[code]?.status === "error")
  }, [rows])

  return {
    rows,
    readyCodes,
    downloadingCodes,
    failedCodes,
    targetLanguage,
    configuredSource,
    announcement,
    prepare,
    refresh,
  }
}

export interface LanguagePacksProps {
  packs: LanguagePacksState
  className?: string
}

export function PackRow({ code, packs, subtitle, children }: {
  code: SupportedLanguageCode
  packs: LanguagePacksState
  subtitle: string
  children: React.ReactNode
}) {
  return (
    <li className="flex items-center justify-between gap-3 border-b border-separator px-2 py-3 last:border-b-0">
      <div className="flex min-w-0 flex-col">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{getLanguageLabel(code)}</span>
          {code === packs.targetLanguage && (
            <Chip size="sm">{t("packTagTarget")}</Chip>
          )}
          {code === packs.configuredSource && (
            <Chip size="sm">{t("packTagSource")}</Chip>
          )}
        </div>
        <Typography.Paragraph size="xs" color="muted" truncate>{subtitle}</Typography.Paragraph>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {children}
      </div>
    </li>
  )
}

export function LanguagePacks({ packs, className = "" }: LanguagePacksProps) {
  const {
    rows,
    readyCodes,
    downloadingCodes,
    failedCodes,
    announcement,
    prepare,
  } = packs

  const englishLabel = getLanguageLabel("en")
  const approximateSize = t("packApproximateSize")

  return (
    <div className={`flex flex-col gap-4 ${className}`}>
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex flex-col gap-0.5">
          <Typography.Paragraph size="sm" weight="semibold">{t("readyPacksHeading")}</Typography.Paragraph>
          <Typography.Paragraph size="xs" color="muted">
            {t("readyPacksDescription")}
          </Typography.Paragraph>
        </div>
        <Chip size="sm" className="shrink-0 tabular-nums">
          {t("readyPacksCount", String(readyCodes.length))}
        </Chip>
      </div>

      <ul className="flex flex-col">
        {downloadingCodes.map(code => (
          <PackRow key={code} code={code} packs={packs} subtitle={t("packDownloadingSubtitle")}>
            <ProgressBar
              className="w-28"
              value={rows[code]?.percent ?? 0}
              color="accent"
              size="sm"
              aria-label={t("packDownloadingSubtitle")}
            >
              <ProgressBar.Track>
                <ProgressBar.Fill />
              </ProgressBar.Track>
              <ProgressBar.Output />
            </ProgressBar>
          </PackRow>
        ))}

        {/* A failure is otherwise only announced to screen readers: without a row the pack
            would vanish from the list the moment its download failed. */}
        {failedCodes.map(code => (
          <PackRow key={code} code={code} packs={packs} subtitle={t("packErrorSubtitle")}>
            <Button size="sm" variant="secondary" onPress={() => void prepare(code)}>
              {t("packRetryButton")}
            </Button>
          </PackRow>
        ))}

        {readyCodes.map(code => (
          <PackRow
            key={code}
            code={code}
            packs={packs}
            subtitle={code === "en"
              ? t("packPivotSubtitle")
              : t("packPairSubtitle", [englishLabel, approximateSize])}
          >
            <Chip size="sm" color="success" variant="soft">
              <Check width={12} height={12} />
              <Chip.Label>{t("packStatusReady")}</Chip.Label>
            </Chip>
          </PackRow>
        ))}
      </ul>

      <div className="border-t border-separator pt-3">
        <Typography.Paragraph size="xs" color="muted">
          {t("packsFootnote")}
        </Typography.Paragraph>
      </div>

      <div role="status" className="sr-only">{announcement}</div>
    </div>
  )
}