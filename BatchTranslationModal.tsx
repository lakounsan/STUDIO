import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  X,
  Languages,
  Loader2,
  Search,
  Volume2,
  Download,
  Check,
  Play,
  AlertCircle,
  FileText,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import {
  TARGET_LANGUAGES,
  type BatchTranslationResponse,
  type DubbingSettings,
  type SubtitleCue,
  type VideoMetadata,
} from "../types/dubbing";
import { UI_COPY } from "../i18n/labels";
import { fetchApiJson, parseApiJson } from "../utils/api";

interface BatchTranslationModalProps {
  open: boolean;
  videoMeta: VideoMetadata | null;
  cues: SubtitleCue[];
  settings: DubbingSettings;
  isBusy: boolean;
  onClose: () => void;
  onSeek: (ms: number) => void;
  onCuesLoaded: (cues: SubtitleCue[], originalSrt: string) => void;
  onApplyLanguage: (
    langCode: string,
    voiceId: string,
    translationsByIndex: Record<number, string>,
    renderImmediately: boolean
  ) => void;
}

// Approximate natural spoken characters-per-second per target script for pre-render timing fit estimates
const CHARS_PER_SEC: Record<string, number> = {
  km: 12.5,
  en: 15.0,
  th: 13.5,
  vi: 14.5,
  zh: 5.2,
  ja: 6.0,
  ko: 6.5,
  fr: 15.0,
  es: 15.5,
};

type FitLevel = "ok" | "tight" | "over";

function estimateCueFit(
  text: string,
  slotMs: number,
  langCode: string,
  speechRate: number
): { estSec: number; ratio: number; level: FitLevel } {
  const clean = text.trim();
  const slotSec = Math.max(0.5, slotMs / 1000);
  if (!clean) return { estSec: 0, ratio: 0, level: "ok" };

  const baseCps = CHARS_PER_SEC[langCode] || 14.0;
  const effectiveCps = baseCps * Math.max(0.65, Math.min(1.6, speechRate || 1.0));
  const estSec = clean.length / effectiveCps;
  const ratio = estSec / slotSec;

  if (ratio <= 1.08) return { estSec, ratio, level: "ok" };
  if (ratio <= 1.32) return { estSec, ratio, level: "tight" };
  return { estSec, ratio, level: "over" };
}

function formatSrtTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
    seconds
  ).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

function parseTimestampMs(ts: string): number {
  const match = ts.trim().match(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/);
  if (!match) return 0;
  return (
    Number(match[1]) * 3600000 +
    Number(match[2]) * 60000 +
    Number(match[3]) * 1000 +
    Number(match[4].padEnd(3, "0").slice(0, 3))
  );
}

function parsePastedInputToCues(raw: string): SubtitleCue[] {
  const cleaned = raw.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];

  if (cleaned.includes("-->")) {
    const blocks = cleaned.split(/\n{2,}/);
    const parsed: SubtitleCue[] = [];
    for (const block of blocks) {
      const lines = block
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const timeIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeIdx === -1) continue;
      const [rawStart, rawEnd] = lines[timeIdx].split("-->").map((s) => s.trim());
      const startMs = parseTimestampMs(rawStart);
      const endMs = Math.max(startMs + 500, parseTimestampMs(rawEnd));
      const text = lines.slice(timeIdx + 1).join(" ").trim();
      if (!text) continue;
      parsed.push({
        index: parsed.length + 1,
        startMs,
        endMs,
        startTime: formatSrtTime(startMs),
        endTime: formatSrtTime(endMs),
        originalText: text,
        translatedText: "",
      });
    }
    if (parsed.length > 0) return parsed;
  }

  // Fallback: plain dialogue lines (one cue per non-empty line, 3.5s window each)
  const lines = cleaned
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line, i) => {
    const startMs = i * 3500;
    const endMs = startMs + 3200;
    return {
      index: i + 1,
      startMs,
      endMs,
      startTime: formatSrtTime(startMs),
      endTime: formatSrtTime(endMs),
      originalText: line,
      translatedText: "",
    };
  });
}

function buildSrtFromMap(cues: SubtitleCue[], byIndex: Record<number, string>): string {
  return cues
    .map((cue, idx) => {
      const text = (byIndex[cue.index] || cue.originalText || "").trim();
      return `${idx + 1}\n${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}\n${text}`;
    })
    .join("\n\n");
}

function getDefaultComparisonLangs(activeLang: string): string[] {
  const candidates = [activeLang, "en", "km", "th", "vi", "ja"];
  const picked: string[] = [];
  for (const code of candidates) {
    if (!picked.includes(code) && TARGET_LANGUAGES.some((l) => l.code === code)) {
      picked.push(code);
    }
    if (picked.length >= 3) break;
  }
  return picked;
}

export const BatchTranslationModal: React.FC<BatchTranslationModalProps> = ({
  open,
  videoMeta,
  cues,
  settings,
  isBusy,
  onClose,
  onSeek,
  onCuesLoaded,
  onApplyLanguage,
}) => {
  const t = UI_COPY[settings.uiLanguage];

  const [selectedLangs, setSelectedLangs] = useState<string[]>(() =>
    getDefaultComparisonLangs(settings.targetLanguage)
  );
  // translations[langCode][cueIndex] = translated text
  const [translations, setTranslations] = useState<Record<string, Record<number, string>>>({});
  const [loadingLangs, setLoadingLangs] = useState<Record<string, boolean>>({});
  const [extractingSrt, setExtractingSrt] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState("");

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appliedLangCode, setAppliedLangCode] = useState<string | null>(null);
  const [auditionKey, setAuditionKey] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const lastCueSigRef = useRef<string>("");

  // Reset cached translations if the underlying source cues change substantially (e.g., new video)
  const cueSignature = useMemo(
    () => cues.map((c) => `${c.index}:${c.originalText}`).join("|"),
    [cues]
  );

  useEffect(() => {
    if (cueSignature !== lastCueSigRef.current) {
      lastCueSigRef.current = cueSignature;
      setTranslations({});
      setAppliedLangCode(null);
    }
  }, [cueSignature]);

  // Seed current targetLanguage column if cues already have translatedText
  useEffect(() => {
    if (!open || cues.length === 0) return;
    const hasExisting = cues.some(
      (c) => c.translatedText && c.translatedText.trim().length > 0
    );
    if (!hasExisting) return;

    setTranslations((prev) => {
      if (prev[settings.targetLanguage]) return prev;
      const mapped: Record<number, string> = {};
      for (const cue of cues) {
        if (cue.translatedText?.trim()) {
          mapped[cue.index] = cue.translatedText;
        }
      }
      if (Object.keys(mapped).length === 0) return prev;
      return { ...prev, [settings.targetLanguage]: mapped };
    });
  }, [open, cues, settings.targetLanguage]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Cleanup preview audio on close/unmount
  useEffect(() => {
    if (!open) {
      audioRef.current?.pause();
      setAuditionKey(null);
    }
    return () => {
      audioRef.current?.pause();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, [open]);

  const isTranslating = useMemo(
    () => Object.values(loadingLangs).some(Boolean),
    [loadingLangs]
  );

  const toggleLanguage = (code: string) => {
    setErrorMsg(null);
    setSelectedLangs((prev) => {
      if (prev.includes(code)) {
        if (prev.length === 1) return prev; // Keep at least 1 selected
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= 5) return prev; // Cap at 5 columns for readable side-by-side layout
      return [...prev, code];
    });
  };

  const runBatchTranslate = async (forceRefresh = false) => {
    if (cues.length === 0 || selectedLangs.length === 0 || isTranslating) return;
    setErrorMsg(null);

    const langsToFetch = forceRefresh
      ? selectedLangs
      : selectedLangs.filter((code) => !translations[code]);

    const targets = langsToFetch.length > 0 ? langsToFetch : selectedLangs;

    const nextLoading: Record<string, boolean> = {};
    for (const code of targets) nextLoading[code] = true;
    setLoadingLangs(nextLoading);

    try {
      const data = await fetchApiJson<BatchTranslationResponse>(
        "/api/dub/batch-translate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cues,
            targetLanguages: targets,
            glossary: settings.pronunciationGlossary,
          }),
        },
        "Failed to translate cues across selected languages."
      );

      setTranslations((prev) => {
        const merged = { ...prev };
        for (const [code, list] of Object.entries(data.results || {})) {
          const map: Record<number, string> = {};
          for (const item of list) {
            map[item.index] = item.translatedText;
          }
          merged[code] = map;
        }
        return merged;
      });

      if (data.errors && Object.keys(data.errors).length > 0) {
        const failedNames = Object.keys(data.errors)
          .map((code) => TARGET_LANGUAGES.find((l) => l.code === code)?.nameEn || code)
          .join(", ");
        setErrorMsg(`Some languages could not be translated (${failedNames}). Please retry.`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to translate cues across selected languages."
      );
    } finally {
      setLoadingLangs({});
    }
  };

  const handleExtractPreRenderSrt = async () => {
    if (!videoMeta || extractingSrt) return;
    setErrorMsg(null);
    setExtractingSrt(true);

    try {
      const data = await fetchApiJson<{ cues: SubtitleCue[]; originalSrt: string }>(
        "/api/dub/extract-srt",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoId: videoMeta.videoId,
            settings,
          }),
        },
        "Failed to extract SRT dialogue from video."
      );

      onCuesLoaded(data.cues, data.originalSrt);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to extract SRT dialogue from video."
      );
    } finally {
      setExtractingSrt(false);
    }
  };

  const handleLoadPastedSrt = () => {
    setErrorMsg(null);
    const parsed = parsePastedInputToCues(pasteInput);
    if (parsed.length === 0) {
      setErrorMsg("Enter valid SRT blocks or at least one line of dialogue.");
      return;
    }
    const origSrt = buildSrtFromMap(parsed, {});
    onCuesLoaded(parsed, origSrt);
    setShowPasteBox(false);
    setPasteInput("");
  };

  const handleCellEdit = (langCode: string, cueIndex: number, value: string) => {
    setTranslations((prev) => ({
      ...prev,
      [langCode]: {
        ...(prev[langCode] || {}),
        [cueIndex]: value,
      },
    }));
  };

  const handleAuditionCell = async (langCode: string, cueIndex: number, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const key = `${langCode}:${cueIndex}`;

    audioRef.current?.pause();
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    if (auditionKey === key) {
      setAuditionKey(null);
      return;
    }

    setAuditionKey(key);
    setErrorMsg(null);

    const langObj = TARGET_LANGUAGES.find((l) => l.code === langCode);
    const previewVoiceId =
      langCode === settings.targetLanguage
        ? settings.voiceId
        : langObj?.voices[0]?.id || settings.voiceId;

    try {
      const res = await fetch("/api/dub/glossary/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: clean,
          settings: {
            ...settings,
            targetLanguage: langCode,
            voiceId: previewVoiceId,
          },
        }),
      });
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok || !contentType.startsWith("audio/")) {
        await parseApiJson(res, "Failed to audition translation voice.");
        throw new Error("Failed to audition translation voice.");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setAuditionKey(null);
      audio.onerror = () => setAuditionKey(null);
      await audio.play();
    } catch (err) {
      setAuditionKey(null);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to play voice preview for this line."
      );
    }
  };

  const handleDownloadLangSrt = (langCode: string) => {
    const langMap = translations[langCode];
    if (!langMap || cues.length === 0) return;
    const srtContent = buildSrtFromMap(cues, langMap);
    const blob = new Blob([srtContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dubcraft_${langCode}_${cues.length}cues.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSelectLanguageAction = (langCode: string, renderImmediately: boolean) => {
    const langMap = translations[langCode];
    if (!langMap) return;
    const langObj = TARGET_LANGUAGES.find((l) => l.code === langCode);
    const voiceId =
      langCode === settings.targetLanguage
        ? settings.voiceId
        : langObj?.voices[0]?.id || settings.voiceId;

    onApplyLanguage(langCode, voiceId, langMap, renderImmediately);
    if (!renderImmediately) {
      setAppliedLangCode(langCode);
      setTimeout(() => setAppliedLangCode(null), 2400);
    } else {
      onClose();
    }
  };

  // Compute per-language summary stats (clean fit count, over count, total chars)
  const columnStats = useMemo(() => {
    const stats: Record<
      string,
      { ready: boolean; fitCount: number; riskCount: number; totalChars: number }
    > = {};
    for (const code of selectedLangs) {
      const langMap = translations[code];
      if (!langMap) {
        stats[code] = { ready: false, fitCount: 0, riskCount: 0, totalChars: 0 };
        continue;
      }
      let fitCount = 0;
      let riskCount = 0;
      let totalChars = 0;
      for (const cue of cues) {
        const txt = langMap[cue.index] || "";
        totalChars += txt.trim().length;
        const rate = cue.speechRate ?? settings.speechRate;
        const est = estimateCueFit(txt, cue.endMs - cue.startMs, code, rate);
        if (est.level === "ok") fitCount++;
        else riskCount++;
      }
      stats[code] = { ready: true, fitCount, riskCount, totalChars };
    }
    return stats;
  }, [selectedLangs, translations, cues, settings.speechRate]);

  // Filter visible cues by search query & timing-risk filter
  const visibleCues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cues.filter((cue) => {
      if (q) {
        const origHit = cue.originalText.toLowerCase().includes(q);
        const transHit = selectedLangs.some((code) =>
          (translations[code]?.[cue.index] || "").toLowerCase().includes(q)
        );
        if (!origHit && !transHit) return false;
      }
      if (warningsOnly) {
        const anyRisk = selectedLangs.some((code) => {
          const txt = translations[code]?.[cue.index];
          if (!txt) return false;
          const rate = cue.speechRate ?? settings.speechRate;
          return estimateCueFit(txt, cue.endMs - cue.startMs, code, rate).level !== "ok";
        });
        if (!anyRisk) return false;
      }
      return true;
    });
  }, [cues, searchQuery, warningsOnly, selectedLangs, translations, settings.speechRate]);

  const anySelectedMissing = useMemo(
    () => selectedLangs.some((code) => !translations[code]),
    [selectedLangs, translations]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.batchTitle}
    >
      <div className="bg-[#121722] border border-slate-800 rounded-xl w-full max-w-[1360px] h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-800 bg-[#0E131D]">
          <div className="min-w-0">
            <h2 className="text-base font-display font-semibold text-slate-100 flex items-center gap-2">
              <Languages className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="truncate">{t.batchTitle}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">{t.batchSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.batchClose}
            className="p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Language Picker & Action Toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-800 bg-[#0B0E14]/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span>{t.batchSelectLangs}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {selectedLangs.length}/5
                </span>
                {cues.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-300">
                      {cues.length} cues
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {TARGET_LANGUAGES.map((lang) => {
                  const isSelected = selectedLangs.includes(lang.code);
                  const isCached = Boolean(translations[lang.code]);
                  const isCurrentStudio = lang.code === settings.targetLanguage;
                  const disabledAdd = !isSelected && selectedLangs.length >= 5;

                  return (
                    <button
                      key={lang.code}
                      type="button"
                      disabled={disabledAdd || isTranslating}
                      onClick={() => toggleLanguage(lang.code)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed ${
                        isSelected
                          ? "bg-blue-600/20 border-blue-500/70 text-blue-200"
                          : "bg-[#121722] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700"
                      }`}
                    >
                      <span>{lang.nameEn.split(" ")[0]}</span>
                      <span className="font-mono text-[10px] uppercase opacity-70">
                        {lang.code}
                      </span>
                      {isCurrentStudio && (
                        <span className="text-[10px] text-emerald-400">· {t.batchActiveTag}</span>
                      )}
                      {isSelected && isCached && !loadingLangs[lang.code] && (
                        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      )}
                      {loadingLangs[lang.code] && (
                        <Loader2 className="w-3 h-3 animate-spin text-blue-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {cues.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={isTranslating || selectedLangs.length === 0}
                    onClick={() => runBatchTranslate(false)}
                    className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap flex items-center gap-2"
                  >
                    {isTranslating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {isTranslating
                      ? t.batchRunning
                      : anySelectedMissing
                      ? t.batchRunBtn
                      : `${t.batchRunBtn} (Refresh)`}
                  </button>

                  {!anySelectedMissing && (
                    <button
                      type="button"
                      disabled={isTranslating}
                      onClick={() => runBatchTranslate(true)}
                      title="Re-translate all selected columns"
                      className="p-2 text-xs bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-300 rounded-lg transition-colors disabled:opacity-45"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => setShowPasteBox((v) => !v)}
                className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  showPasteBox
                    ? "bg-slate-800 border-slate-600 text-slate-100"
                    : "bg-[#161C28] border-slate-700/80 text-slate-300 hover:text-slate-100"
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                {t.batchPasteToggle}
              </button>
            </div>
          </div>

          {/* Optional Paste SRT Drawer */}
          {showPasteBox && (
            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <textarea
                rows={4}
                value={pasteInput}
                onChange={(e) => setPasteInput(e.target.value)}
                placeholder={t.batchPastePlaceholder}
                className="w-full px-3 py-2 text-xs font-mono text-slate-100 bg-[#0B0E14] border border-slate-700 focus:border-blue-500 rounded-lg focus:outline-none resize-y"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasteBox(false)}
                  className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
                >
                  {t.batchClose}
                </button>
                <button
                  type="button"
                  disabled={!pasteInput.trim()}
                  onClick={handleLoadPastedSrt}
                  className="px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white rounded-lg transition-colors"
                >
                  {t.batchLoadPastedBtn}
                </button>
              </div>
            </div>
          )}

          {/* Filter Bar & Notices */}
          {cues.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.batchSearchPlaceholder}
                  className="w-full pl-8 pr-3 py-1.5 text-xs text-slate-100 bg-[#121722] border border-slate-800 focus:border-blue-500 rounded-lg focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-3">
                {appliedLangCode && (
                  <span className="text-xs text-emerald-400 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    {t.batchAppliedToast} (
                    {TARGET_LANGUAGES.find((l) => l.code === appliedLangCode)?.nameEn ||
                      appliedLangCode}
                    )
                  </span>
                )}

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={warningsOnly}
                    onChange={(e) => setWarningsOnly(e.target.checked)}
                    className="w-3.5 h-3.5 accent-amber-500 rounded cursor-pointer"
                  />
                  <span>{t.batchWarningsOnly}</span>
                </label>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-950/40 border border-red-800/80 text-xs text-red-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span className="truncate">{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-300 hover:text-white shrink-0"
              >
                ×
              </button>
            </div>
          )}
        </div>

        {/* Main Workspace Body */}
        {cues.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <div className="w-12 h-12 rounded-xl bg-[#0B0E14] border border-slate-800 flex items-center justify-center mb-4">
              <Languages className="w-6 h-6 text-blue-400" />
            </div>
            <h3 className="text-sm font-semibold text-slate-100">{t.batchEmptyTitle}</h3>
            <p className="text-xs text-slate-400 max-w-md mt-1.5 leading-relaxed">
              {videoMeta ? t.batchEmptyWithVideo : t.batchEmptyNoVideo}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {videoMeta && (
                <button
                  type="button"
                  disabled={extractingSrt || isBusy}
                  onClick={handleExtractPreRenderSrt}
                  className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg transition-colors flex items-center gap-2"
                >
                  {extractingSrt ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {extractingSrt ? t.batchExtracting : t.batchExtractBtn}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowPasteBox(true)}
                className="px-4 py-2 text-xs font-medium bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                {t.batchPasteToggle}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-left min-w-[780px]">
              <thead className="sticky top-0 z-20 bg-[#0E131D] border-b border-slate-800">
                <tr>
                  {/* Sticky Source Dialogue Column Header */}
                  <th className="sticky left-0 z-30 bg-[#0E131D] border-r border-slate-800 px-4 py-3 align-top w-[280px] min-w-[260px]">
                    <div className="text-xs font-semibold text-slate-200">{t.batchColSource}</div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
                      {visibleCues.length} / {cues.length} cues
                    </div>
                  </th>

                  {/* Selected Target Language Columns */}
                  {selectedLangs.map((code) => {
                    const langMeta = TARGET_LANGUAGES.find((l) => l.code === code);
                    const stat = columnStats[code];
                    const isColLoading = Boolean(loadingLangs[code]);
                    const isCurrentStudio = code === settings.targetLanguage;

                    return (
                      <th
                        key={code}
                        className="px-4 py-3 align-top border-r border-slate-800/80 min-w-[270px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                              <span className="truncate">
                                {settings.uiLanguage === "km"
                                  ? langMeta?.nameKm || code
                                  : langMeta?.nameEn || code}
                              </span>
                              {isCurrentStudio && (
                                <span className="text-[11px] font-normal text-emerald-400 shrink-0">
                                  · {t.batchActiveTag}
                                </span>
                              )}
                            </div>

                            {stat?.ready ? (
                              <div className="mt-1 flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400 font-normal">
                                <span className="text-emerald-400">
                                  {stat.fitCount} {t.batchFitOk}
                                </span>
                                {stat.riskCount > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-amber-400">
                                      {stat.riskCount} {t.batchFitTight}/{t.batchFitOver}
                                    </span>
                                  </>
                                )}
                                <span aria-hidden="true">·</span>
                                <span>{stat.totalChars} ch</span>
                              </div>
                            ) : (
                              <div className="mt-1 text-[11px] text-slate-500 font-normal">
                                {isColLoading ? t.batchRunning : t.batchSelectPrompt}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Column Actions (Apply, Render MP4, Download SRT) */}
                        {stat?.ready && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSelectLanguageAction(code, false)}
                              className="px-2.5 py-1 text-[11px] font-medium bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-md transition-colors whitespace-nowrap disabled:opacity-45"
                            >
                              {t.batchUseLanguage}
                            </button>

                            {videoMeta && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSelectLanguageAction(code, true)}
                                className="px-2.5 py-1 text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-md transition-colors whitespace-nowrap flex items-center gap-1 disabled:opacity-45"
                              >
                                <Play className="w-2.5 h-2.5 fill-current" />
                                {t.batchRenderLanguage}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleDownloadLangSrt(code)}
                              title={`Download ${code.toUpperCase()} .SRT`}
                              className="px-2 py-1 text-[11px] font-medium bg-[#0B0E14] hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-md transition-colors whitespace-nowrap flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              {t.batchDownloadSrt}
                            </button>
                          </div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-800/70">
                {visibleCues.length === 0 ? (
                  <tr>
                    <td
                      colSpan={selectedLangs.length + 1}
                      className="px-6 py-12 text-center text-xs text-slate-400"
                    >
                      {t.batchNoMatches}
                    </td>
                  </tr>
                ) : (
                  visibleCues.map((cue) => {
                    const slotSec = Math.max(0.4, (cue.endMs - cue.startMs) / 1000);
                    const cueRate = cue.speechRate ?? settings.speechRate;

                    return (
                      <tr key={cue.index} className="hover:bg-slate-800/20 align-top">
                        {/* Sticky Original Source Cell */}
                        <td className="sticky left-0 z-10 bg-[#121722] border-r border-slate-800 px-4 py-3 w-[280px] min-w-[260px]">
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <button
                              type="button"
                              onClick={() => onSeek(cue.startMs)}
                              className="text-[11px] font-mono tabular-nums text-slate-400 hover:text-blue-400 transition-colors"
                            >
                              <span className="text-slate-200 font-semibold mr-1.5">
                                #{cue.index}
                              </span>
                              {cue.startTime.slice(0, 8)} → {cue.endTime.slice(0, 8)}
                            </button>
                            <span className="text-[11px] font-mono tabular-nums text-slate-500">
                              {slotSec.toFixed(1)}s
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {cue.originalText}
                          </p>
                        </td>

                        {/* Target Language Translation Cells */}
                        {selectedLangs.map((code) => {
                          const isColLoading = Boolean(loadingLangs[code]);
                          const langMap = translations[code];
                          const text = langMap?.[cue.index] ?? "";
                          const cellKey = `${code}:${cue.index}`;
                          const isPlayingThis = auditionKey === cellKey;

                          if (isColLoading) {
                            return (
                              <td
                                key={code}
                                className="px-4 py-3 border-r border-slate-800/60 min-w-[270px]"
                              >
                                <div className="h-[68px] rounded-lg bg-slate-800/50 animate-pulse" />
                                <div className="h-3 w-28 mt-2 rounded bg-slate-800/40 animate-pulse" />
                              </td>
                            );
                          }

                          if (!langMap) {
                            return (
                              <td
                                key={code}
                                className="px-4 py-3 border-r border-slate-800/60 min-w-[270px] text-xs text-slate-600"
                              >
                                —
                              </td>
                            );
                          }

                          const fit = estimateCueFit(
                            text,
                            cue.endMs - cue.startMs,
                            code,
                            cueRate
                          );
                          const fitLabel =
                            fit.level === "ok"
                              ? t.batchFitOk
                              : fit.level === "tight"
                              ? t.batchFitTight
                              : t.batchFitOver;
                          const fitColorClass =
                            fit.level === "ok"
                              ? "text-emerald-400"
                              : fit.level === "tight"
                              ? "text-amber-400"
                              : "text-red-400";

                          return (
                            <td
                              key={code}
                              className="px-4 py-3 border-r border-slate-800/60 min-w-[270px]"
                            >
                              <textarea
                                rows={2}
                                value={text}
                                onChange={(e) => handleCellEdit(code, cue.index, e.target.value)}
                                aria-label={`Cue ${cue.index} ${code} translation`}
                                className="w-full px-2.5 py-2 text-xs text-slate-100 bg-[#0B0E14] border border-slate-800 focus:border-blue-500 rounded-lg focus:outline-none resize-y leading-relaxed"
                              />

                              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                                <div className="flex items-center gap-1.5 font-mono tabular-nums text-slate-400">
                                  <span>~{fit.estSec.toFixed(1)}s</span>
                                  <span aria-hidden="true">·</span>
                                  <span className={`font-sans font-medium ${fitColorClass}`}>
                                    {fitLabel}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-slate-500">{text.trim().length} ch</span>
                                </div>

                                <button
                                  type="button"
                                  disabled={!text.trim()}
                                  onClick={() => handleAuditionCell(code, cue.index, text)}
                                  title={t.batchAuditionLine}
                                  className={`p-1 rounded-md border transition-colors disabled:opacity-35 ${
                                    isPlayingThis
                                      ? "bg-blue-600 border-blue-500 text-white"
                                      : "bg-[#0B0E14] border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-600"
                                  }`}
                                >
                                  {isPlayingThis ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Volume2 className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
