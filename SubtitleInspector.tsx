import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Copy,
  Check,
  RefreshCw,
  Download,
  FileText,
  Sparkles,
  Plus,
  Trash2,
  Volume2,
  Loader2,
  BookA,
  ArrowRight,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import type {
  DubbingSettings,
  PronunciationCategory,
  PronunciationEntry,
  SubtitleCue,
  UILanguage,
} from "../types/dubbing";
import { UI_COPY } from "../i18n/labels";
import { fetchApiJson, parseApiJson } from "../utils/api";

interface SubtitleInspectorProps {
  videoId: string | null;
  jobId: string | null;
  cues: SubtitleCue[];
  originalSrt: string;
  translatedSrt: string;
  currentTimeMs: number;
  uiLanguage: UILanguage;
  settings: DubbingSettings;
  isBusy: boolean;
  onUpdateCueText: (index: number, newTranslatedText: string) => void;
  onUpdateCueProsody: (
    index: number,
    patch: Partial<Pick<SubtitleCue, "speechRate" | "voicePitch" | "actualSpeechMs" | "tempoApplied" | "audioReady">>
  ) => void;
  onUpdateGlossary: (next: PronunciationEntry[]) => void;
  onSeek: (ms: number) => void;
  onApplyRemix: () => void;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countGlossaryMatches(entry: PronunciationEntry, cues: SubtitleCue[]): number {
  const rawTerm = entry.term.trim();
  if (!rawTerm || cues.length === 0) return 0;
  const escaped = escapeRegExp(rawTerm);
  const startsAsciiWord = /^[A-Za-z0-9_]/.test(rawTerm);
  const endsAsciiWord = /[A-Za-z0-9_]$/.test(rawTerm);
  const prefix = startsAsciiWord ? "(?<![A-Za-z0-9_])" : "";
  const suffix = endsAsciiWord ? "(?![A-Za-z0-9_])" : "";
  const flags = entry.caseSensitive ? "g" : "gi";
  let regex: RegExp;
  try {
    regex = new RegExp(`${prefix}${escaped}${suffix}`, flags);
  } catch {
    return 0;
  }

  let total = 0;
  for (const cue of cues) {
    const target = (cue.translatedText || cue.originalText || "").trim();
    if (!target) continue;
    const matches = target.match(regex);
    if (matches) total += matches.length;
  }
  return total;
}

function createEntryId(): string {
  return `gloss_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export const SubtitleInspector: React.FC<SubtitleInspectorProps> = ({
  videoId,
  jobId,
  cues,
  originalSrt,
  translatedSrt,
  currentTimeMs,
  uiLanguage,
  settings,
  isBusy,
  onUpdateCueText,
  onUpdateCueProsody,
  onUpdateGlossary,
  onSeek,
  onApplyRemix,
}) => {
  const t = UI_COPY[uiLanguage];
  const [activeTab, setActiveTab] = useState<"cues" | "raw" | "timing" | "glossary">("cues");
  const [rawView, setRawView] = useState<"translated" | "original">("translated");
  const [copied, setCopied] = useState(false);
  const [hasEdits, setHasEdits] = useState(false);
  const [playingCueIdx, setPlayingCueIdx] = useState<number | null>(null);
  const [synthesizingCueIdx, setSynthesizingCueIdx] = useState<number | null>(null);
  const [dirtyCues, setDirtyCues] = useState<Record<number, boolean>>({});

  // Glossary form & AI state
  const [termInput, setTermInput] = useState("");
  const [phoneticInput, setPhoneticInput] = useState("");
  const [categoryInput, setCategoryInput] = useState<PronunciationCategory>("brand");
  const [caseSensitiveInput, setCaseSensitiveInput] = useState(false);
  const [suggestingTerm, setSuggestingTerm] = useState(false);
  const [scanningCues, setScanningCues] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [glossaryNotice, setGlossaryNotice] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const glossary = settings.pronunciationGlossary || [];
  const enabledGlossaryCount = useMemo(
    () => glossary.filter((g) => g.enabled && g.term.trim() && g.phonetic.trim()).length,
    [glossary]
  );

  const starterExamples = useMemo(() => {
    if (settings.targetLanguage === "km") {
      return [
        { term: "NVIDIA", phonetic: "អ៊ែន-វី-ឌៀ", category: "brand" as PronunciationCategory, caseSensitive: false },
        { term: "API", phonetic: "អេ-ភី-អាយ", category: "acronym" as PronunciationCategory, caseSensitive: true },
        { term: "SaaS", phonetic: "សាស", category: "acronym" as PronunciationCategory, caseSensitive: true },
      ];
    }
    return [
      { term: "NVIDIA", phonetic: "En-vid-ee-uh", category: "brand" as PronunciationCategory, caseSensitive: false },
      { term: "API", phonetic: "A P I", category: "acronym" as PronunciationCategory, caseSensitive: true },
      { term: "SaaS", phonetic: "Sass", category: "acronym" as PronunciationCategory, caseSensitive: true },
    ];
  }, [settings.targetLanguage]);

  const matchCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (cues.length === 0) return map;
    for (const entry of glossary) {
      map.set(entry.id, countGlossaryMatches(entry, cues));
    }
    return map;
  }, [glossary, cues]);

  useEffect(() => {
    return () => {
      previewAudioRef.current?.pause();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const commitGlossary = (next: PronunciationEntry[]) => {
    onUpdateGlossary(next);
    if (cues.length > 0) {
      setHasEdits(true);
    }
  };

  const handleTextEdit = (index: number, val: string) => {
    setHasEdits(true);
    setDirtyCues((prev) => ({ ...prev, [index]: true }));
    onUpdateCueText(index, val);
  };

  const handleCueCadenceChange = (
    index: number,
    patch: { speechRate?: number; voicePitch?: number }
  ) => {
    setHasEdits(true);
    setDirtyCues((prev) => ({ ...prev, [index]: true }));
    onUpdateCueProsody(index, patch);
  };

  const handlePlayCueAudio = async (cue: SubtitleCue, nextCueStartMs: number | null) => {
    if (!videoId) return;

    previewAudioRef.current?.pause();

    const needsResynth = Boolean(dirtyCues[cue.index]) || !cue.audioReady;
    let audioUrl = `/api/dub/cue-audio/${videoId}/${cue.index}?t=${Date.now()}`;

    if (needsResynth) {
      setSynthesizingCueIdx(cue.index);
      try {
        const data = await fetchApiJson<{
          audioUrl: string;
          actualSpeechMs: number;
          tempoApplied: number;
        }>(
          "/api/dub/cue-preview",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              videoId,
              cue,
              nextCueStartMs,
              settings,
            }),
          },
          "Failed to synthesize cue preview."
        );
        audioUrl = data.audioUrl;
        setDirtyCues((prev) => ({ ...prev, [cue.index]: false }));
        onUpdateCueProsody(cue.index, {
          actualSpeechMs: data.actualSpeechMs,
          tempoApplied: data.tempoApplied,
          audioReady: true,
        });
      } catch {
        setSynthesizingCueIdx(null);
        return;
      } finally {
        setSynthesizingCueIdx(null);
      }
    }

    setPlayingCueIdx(cue.index);
    const audio = new Audio(audioUrl);
    previewAudioRef.current = audio;
    audio.onended = () => setPlayingCueIdx(null);
    audio.onerror = () => setPlayingCueIdx(null);
    audio.play().catch(() => setPlayingCueIdx(null));
  };

  const handleCopySrt = async () => {
    const content = rawView === "translated" ? translatedSrt : originalSrt;
    if (!content) return;
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleAddGlossaryEntry = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanTerm = termInput.trim();
    const cleanPhonetic = phoneticInput.trim();
    if (!cleanTerm || !cleanPhonetic) return;

    setGlossaryNotice(null);
    const existingIdx = glossary.findIndex(
      (g) => g.term.trim().toLowerCase() === cleanTerm.toLowerCase()
    );

    if (existingIdx >= 0) {
      const updated = glossary.map((item, idx) =>
        idx === existingIdx
          ? {
              ...item,
              term: cleanTerm,
              phonetic: cleanPhonetic,
              category: categoryInput,
              caseSensitive: caseSensitiveInput,
              enabled: true,
            }
          : item
      );
      commitGlossary(updated);
    } else {
      const nextEntry: PronunciationEntry = {
        id: createEntryId(),
        term: cleanTerm,
        phonetic: cleanPhonetic,
        category: categoryInput,
        caseSensitive: caseSensitiveInput,
        enabled: true,
      };
      commitGlossary([nextEntry, ...glossary]);
    }

    setTermInput("");
    setPhoneticInput("");
    setCaseSensitiveInput(false);
  };

  const handleAddQuickStarter = (starter: {
    term: string;
    phonetic: string;
    category: PronunciationCategory;
    caseSensitive: boolean;
  }) => {
    setGlossaryNotice(null);
    if (glossary.some((g) => g.term.trim().toLowerCase() === starter.term.toLowerCase())) {
      return;
    }
    commitGlossary([
      {
        id: createEntryId(),
        term: starter.term,
        phonetic: starter.phonetic,
        category: starter.category,
        caseSensitive: starter.caseSensitive,
        enabled: true,
      },
      ...glossary,
    ]);
  };

  const handleUpdateEntry = (id: string, patch: Partial<PronunciationEntry>) => {
    commitGlossary(glossary.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const handleRemoveEntry = (id: string) => {
    commitGlossary(glossary.filter((item) => item.id !== id));
  };

  const handleSuggestSingleTerm = async () => {
    const cleanTerm = termInput.trim();
    if (!cleanTerm || suggestingTerm) return;
    setSuggestingTerm(true);
    setGlossaryNotice(null);

    try {
      const data = await fetchApiJson<{
        suggestions?: Array<{
          term?: string;
          phonetic?: string;
          category?: PronunciationCategory;
          caseSensitive?: boolean;
          notes?: string;
        }>;
      }>(
        "/api/dub/glossary/suggest",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            term: cleanTerm,
            targetLanguage: settings.targetLanguage,
          }),
        },
        "Failed to generate phonetic suggestion."
      );
      const first = Array.isArray(data.suggestions) ? data.suggestions[0] : null;
      if (first?.phonetic) {
        setPhoneticInput(first.phonetic);
        if (first.category) setCategoryInput(first.category);
        if (typeof first.caseSensitive === "boolean") {
          setCaseSensitiveInput(first.caseSensitive);
        }
      }
    } catch (err) {
      setGlossaryNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to generate phonetic suggestion.",
      });
    } finally {
      setSuggestingTerm(false);
    }
  };

  const handleScanSubtitles = async () => {
    if (cues.length === 0 || scanningCues) return;
    setScanningCues(true);
    setGlossaryNotice(null);

    try {
      const data = await fetchApiJson<{
        suggestions?: Array<{
          term?: string;
          phonetic?: string;
          category?: PronunciationCategory;
          caseSensitive?: boolean;
          notes?: string;
        }>;
      }>(
        "/api/dub/glossary/suggest",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cues,
            targetLanguage: settings.targetLanguage,
            existingTerms: glossary.map((g) => g.term),
          }),
        },
        "Failed to scan subtitles with AI."
      );

      const suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
      if (suggestions.length === 0) {
        setGlossaryNotice({ type: "info", text: t.glossaryNoSuggestions });
        return;
      }

      const existingKeys = new Set(glossary.map((g) => g.term.trim().toLowerCase()));
      const newEntries: PronunciationEntry[] = [];
      for (const s of suggestions) {
        const cleanTerm = String(s.term || "").trim();
        const cleanPhonetic = String(s.phonetic || "").trim();
        if (!cleanTerm || !cleanPhonetic || existingKeys.has(cleanTerm.toLowerCase())) continue;
        existingKeys.add(cleanTerm.toLowerCase());
        newEntries.push({
          id: createEntryId(),
          term: cleanTerm,
          phonetic: cleanPhonetic,
          category: s.category || "brand",
          caseSensitive: Boolean(s.caseSensitive),
          enabled: true,
          notes: s.notes || undefined,
        });
      }

      if (newEntries.length === 0) {
        setGlossaryNotice({ type: "info", text: t.glossaryNoSuggestions });
      } else {
        commitGlossary([...newEntries, ...glossary]);
        setGlossaryNotice({
          type: "info",
          text: `${t.glossaryAddedCount} (+${newEntries.length})`,
        });
      }
    } catch (err) {
      setGlossaryNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to scan subtitles with AI.",
      });
    } finally {
      setScanningCues(false);
    }
  };

  const handlePreviewPhonetic = async (id: string, phoneticText: string) => {
    const text = phoneticText.trim();
    if (!text) return;

    previewAudioRef.current?.pause();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }

    setPreviewingId(id);
    setGlossaryNotice(null);

    try {
      const res = await fetch("/api/dub/glossary/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, settings }),
      });
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok || !contentType.startsWith("audio/")) {
        await parseApiJson(res, "Failed to preview pronunciation.");
        throw new Error("Failed to preview pronunciation.");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => setPreviewingId(null);
      audio.onerror = () => setPreviewingId(null);
      await audio.play();
    } catch (err) {
      setPreviewingId(null);
      setGlossaryNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to preview pronunciation.",
      });
    }
  };

  const categoryLabel = (cat: PronunciationCategory) => {
    switch (cat) {
      case "brand":
        return t.glossaryCategoryBrand;
      case "acronym":
        return t.glossaryCategoryAcronym;
      case "name":
        return t.glossaryCategoryName;
      default:
        return t.glossaryCategoryCustom;
    }
  };

  return (
    <div className="bg-[#121722] border border-slate-800 rounded-xl flex flex-col h-full min-h-[540px] max-h-[760px] overflow-hidden">
      {/* Segmented Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800">
        <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-slate-800 rounded-lg overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setActiveTab("cues")}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === "cues"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.tabCues}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("raw")}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === "raw"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.tabRawSrt}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("timing")}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === "timing"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.tabTiming}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("glossary")}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === "glossary"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <BookA className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span>{t.tabGlossary}</span>
            {enabledGlossaryCount > 0 && (
              <span className="font-mono tabular-nums text-[11px] text-blue-400">
                ({enabledGlossaryCount})
              </span>
            )}
          </button>
        </div>

        {hasEdits && cues.length > 0 && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setHasEdits(false);
              onApplyRemix();
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t.applyRemix}
          </button>
        )}
      </div>

      {/* Tab Content */}
      {activeTab === "glossary" ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Glossary Header & AI Scan Action */}
          <div className="px-4 py-3 border-b border-slate-800/80 bg-[#0E131D]/60 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>{t.glossaryTitle}</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  {t.glossaryDesc}
                </p>
              </div>
              <button
                type="button"
                disabled={cues.length === 0 || scanningCues}
                title={cues.length === 0 ? t.glossaryScanNoCues : t.glossaryScanBtn}
                onClick={handleScanSubtitles}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161C28] hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed border border-slate-700/80 text-blue-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {scanningCues ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {scanningCues ? t.glossaryScanning : t.glossaryScanBtn}
              </button>
            </div>

            {glossaryNotice && (
              <div
                className={`px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 border ${
                  glossaryNotice.type === "error"
                    ? "bg-red-950/40 border-red-800/80 text-red-200"
                    : "bg-blue-950/35 border-blue-800/60 text-blue-200"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {glossaryNotice.type === "error" ? (
                    <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  )}
                  <span className="truncate">{glossaryNotice.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setGlossaryNotice(null)}
                  className="text-[11px] opacity-75 hover:opacity-100 shrink-0"
                >
                  ×
                </button>
              </div>
            )}
          </div>

          {/* Add Custom Rule Form */}
          <form
            onSubmit={handleAddGlossaryEntry}
            className="p-4 border-b border-slate-800 space-y-2.5 bg-[#0B0E14]/40"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  {t.glossaryTermLabel}
                </label>
                <input
                  type="text"
                  value={termInput}
                  onChange={(e) => setTermInput(e.target.value)}
                  placeholder={t.glossaryTermPlaceholder}
                  className="w-full px-3 py-2 text-xs text-slate-100 bg-[#0B0E14] border border-slate-700/80 focus:border-blue-500 rounded-lg focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-medium text-slate-400">
                    {t.glossaryPhoneticLabel}
                  </label>
                  <button
                    type="button"
                    disabled={!termInput.trim() || suggestingTerm}
                    onClick={handleSuggestSingleTerm}
                    className="flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    {suggestingTerm ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    {t.glossaryAiSuggest}
                  </button>
                </div>
                <input
                  type="text"
                  value={phoneticInput}
                  onChange={(e) => setPhoneticInput(e.target.value)}
                  placeholder={t.glossaryPhoneticPlaceholder}
                  className="w-full px-3 py-2 text-xs text-slate-100 bg-[#0B0E14] border border-slate-700/80 focus:border-blue-500 rounded-lg focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-2">
                <select
                  aria-label="Entry category"
                  value={categoryInput}
                  onChange={(e) => setCategoryInput(e.target.value as PronunciationCategory)}
                  className="px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-blue-500"
                >
                  <option value="brand">{t.glossaryCategoryBrand}</option>
                  <option value="acronym">{t.glossaryCategoryAcronym}</option>
                  <option value="name">{t.glossaryCategoryName}</option>
                  <option value="custom">{t.glossaryCategoryCustom}</option>
                </select>

                <button
                  type="button"
                  aria-pressed={caseSensitiveInput}
                  onClick={() => setCaseSensitiveInput((v) => !v)}
                  title={t.glossaryCaseSensitive}
                  className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border transition-colors ${
                    caseSensitiveInput
                      ? "bg-blue-500/15 border-blue-500/70 text-blue-300"
                      : "bg-[#0B0E14] border-slate-700/80 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Aa
                </button>
              </div>

              <button
                type="submit"
                disabled={!termInput.trim() || !phoneticInput.trim()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {t.glossaryAddBtn}
              </button>
            </div>
          </form>

          {/* Glossary Entries List or Empty State */}
          {glossary.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
              <BookA className="w-9 h-9 text-slate-600 mb-3" />
              <h4 className="text-sm font-medium text-slate-200">{t.glossaryEmptyTitle}</h4>
              <p className="text-xs text-slate-400 max-w-xs mt-1.5 leading-relaxed">
                {t.glossaryEmptyBody}
              </p>

              <div className="mt-5 w-full max-w-sm">
                <div className="text-[11px] text-slate-500 mb-2">{t.glossaryQuickExamples}</div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {starterExamples.map((ex) => (
                    <button
                      key={ex.term}
                      type="button"
                      onClick={() => handleAddQuickStarter(ex)}
                      className="px-2.5 py-1.5 text-xs bg-[#0B0E14] hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 rounded-lg transition-colors flex items-center gap-1.5"
                    >
                      <span className="font-mono font-medium text-slate-100">{ex.term}</span>
                      <ArrowRight className="w-3 h-3 text-slate-500" />
                      <span className="text-blue-300">{ex.phonetic}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
              {glossary.map((entry) => {
                const hits = matchCounts.get(entry.id) || 0;
                const isPreviewing = previewingId === entry.id;
                return (
                  <div
                    key={entry.id}
                    className={`p-3.5 transition-colors ${
                      entry.enabled ? "hover:bg-slate-800/25" : "opacity-55 bg-[#0B0E14]/30"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={entry.enabled}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { enabled: e.target.checked })
                        }
                        aria-label={`Enable rule for ${entry.term}`}
                        className="w-3.5 h-3.5 accent-blue-500 rounded shrink-0 cursor-pointer"
                      />

                      <div className="flex-1 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.25fr)] items-center gap-1.5 min-w-0">
                        <input
                          type="text"
                          value={entry.term}
                          onChange={(e) => handleUpdateEntry(entry.id, { term: e.target.value })}
                          aria-label={t.glossaryTermLabel}
                          className="w-full px-2.5 py-1.5 text-xs font-mono font-medium text-slate-100 bg-[#0B0E14] border border-slate-800 focus:border-blue-500 rounded-md focus:outline-none"
                        />
                        <ArrowRight className="w-3.5 h-3.5 text-slate-500 hidden sm:block shrink-0" />
                        <input
                          type="text"
                          value={entry.phonetic}
                          onChange={(e) =>
                            handleUpdateEntry(entry.id, { phonetic: e.target.value })
                          }
                          aria-label={t.glossaryPhoneticLabel}
                          className="w-full px-2.5 py-1.5 text-xs text-blue-200 bg-[#0B0E14] border border-slate-800 focus:border-blue-500 rounded-md focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={!entry.phonetic.trim() || isPreviewing}
                          onClick={() => handlePreviewPhonetic(entry.id, entry.phonetic)}
                          title={t.glossaryPreviewVoice}
                          className={`p-1.5 rounded-md border transition-colors ${
                            isPreviewing
                              ? "bg-blue-600 border-blue-500 text-white"
                              : "bg-[#0B0E14] border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-500"
                          }`}
                        >
                          {isPreviewing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveEntry(entry.id)}
                          aria-label={`Delete ${entry.term}`}
                          className="p-1.5 rounded-md border bg-[#0B0E14] border-slate-800 text-slate-400 hover:text-red-400 hover:border-red-900/70 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 pl-5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <div className="flex items-center gap-2 min-w-0">
                        <span>{categoryLabel(entry.category)}</span>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateEntry(entry.id, {
                              caseSensitive: !entry.caseSensitive,
                            })
                          }
                          className={`font-mono transition-colors ${
                            entry.caseSensitive
                              ? "text-blue-400 font-semibold"
                              : "text-slate-500 hover:text-slate-300"
                          }`}
                          title={t.glossaryCaseSensitive}
                        >
                          {entry.caseSensitive ? "Aa exact" : "aa/AA any"}
                        </button>
                        {entry.notes && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate text-slate-500">{entry.notes}</span>
                          </>
                        )}
                      </div>

                      {cues.length > 0 && (
                        <span
                          className={`font-mono tabular-nums shrink-0 ${
                            hits > 0 ? "text-emerald-400" : "text-slate-500"
                          }`}
                        >
                          {hits} {t.glossaryMatches}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : cues.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
          <FileText className="w-10 h-10 text-slate-600 mb-3" />
          <h3 className="text-sm font-medium text-slate-200">{t.emptyCuesTitle}</h3>
          <p className="text-xs text-slate-400 max-w-xs mt-1.5 leading-relaxed">
            {t.emptyCuesBody}
          </p>
        </div>
      ) : activeTab === "cues" ? (
        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
          {cues.map((cue, idx) => {
            const isActive = currentTimeMs >= cue.startMs && currentTimeMs <= cue.endMs;
            const nextCueStartMs = idx + 1 < cues.length ? cues[idx + 1].startMs : null;
            const cueRate = cue.speechRate ?? settings.speechRate;
            const cuePitch = cue.voicePitch ?? settings.voicePitch;
            const hasCustomRate =
              cue.speechRate !== undefined && Math.abs(cue.speechRate - settings.speechRate) >= 0.01;
            const hasCustomPitch =
              cue.voicePitch !== undefined && Math.abs(cue.voicePitch - settings.voicePitch) >= 0.1;
            const hasCustomCadence = hasCustomRate || hasCustomPitch;
            const isCueSynth = synthesizingCueIdx === cue.index;

            return (
              <div
                key={cue.index}
                className={`p-4 transition-colors ${
                  isActive ? "bg-blue-500/8" : "hover:bg-slate-800/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => onSeek(cue.startMs)}
                    className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400 hover:text-blue-400 transition-colors"
                  >
                    <span className="text-slate-200 font-semibold">#{cue.index}</span>
                    <span>
                      {cue.startTime} → {cue.endTime}
                    </span>
                  </button>

                  <div className="flex items-center gap-2">
                    {cue.tempoApplied && cue.tempoApplied > 1.02 && (
                      <span className="text-[11px] font-mono tabular-nums text-amber-400">
                        {cue.tempoApplied.toFixed(2)}x sync
                      </span>
                    )}
                    {(cue.audioReady || Boolean(videoId)) && (
                      <button
                        type="button"
                        disabled={isCueSynth || isBusy}
                        onClick={() => handlePlayCueAudio(cue, nextCueStartMs)}
                        className={`p-1.5 rounded-md border transition-colors disabled:opacity-50 ${
                          playingCueIdx === cue.index || isCueSynth
                            ? "bg-blue-600 border-blue-500 text-white"
                            : "bg-[#0B0E14] border-slate-700 text-slate-300 hover:text-white hover:border-slate-500"
                        }`}
                        title={t.cueAuditionTitle}
                      >
                        {isCueSynth ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Original Text */}
                <p className="text-xs text-slate-400 mb-2 leading-relaxed">
                  {cue.originalText}
                </p>

                {/* Editable Translated Text */}
                <textarea
                  rows={2}
                  value={cue.translatedText}
                  onChange={(e) => handleTextEdit(cue.index, e.target.value)}
                  placeholder="Translating..."
                  className="w-full px-3 py-2 text-sm text-slate-100 bg-[#0B0E14] border border-slate-800 focus:border-blue-500 rounded-lg focus:outline-none resize-none leading-relaxed"
                />

                {/* Per-Cue Cadence Sliders: Speaking Rate & Pitch */}
                <div className="mt-2.5 px-3 py-2 rounded-lg bg-[#0B0E14]/70 border border-slate-800/80 flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">{t.cueRateLabel}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          hasCustomRate ? "text-blue-400 font-medium" : "text-slate-400"
                        }`}
                      >
                        {cueRate.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label={`Cue #${cue.index} ${t.cueRateLabel}`}
                      disabled={isBusy}
                      min={0.6}
                      max={1.6}
                      step={0.05}
                      value={cueRate}
                      onChange={(e) =>
                        handleCueCadenceChange(cue.index, { speechRate: Number(e.target.value) })
                      }
                      className="w-full h-1 accent-blue-500 cursor-pointer disabled:opacity-50"
                    />
                  </div>

                  <div className="hidden sm:block w-px h-6 bg-slate-800 shrink-0" />

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">{t.cuePitchLabel}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          hasCustomPitch ? "text-emerald-400 font-medium" : "text-slate-400"
                        }`}
                      >
                        {cuePitch > 0 ? `+${cuePitch.toFixed(1)}` : cuePitch.toFixed(1)} st
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label={`Cue #${cue.index} ${t.cuePitchLabel}`}
                      disabled={isBusy}
                      min={-6}
                      max={6}
                      step={0.5}
                      value={cuePitch}
                      onChange={(e) =>
                        handleCueCadenceChange(cue.index, { voicePitch: Number(e.target.value) })
                      }
                      className="w-full h-1 accent-emerald-500 cursor-pointer disabled:opacity-50"
                    />
                  </div>

                  {hasCustomCadence && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleCueCadenceChange(cue.index, {
                          speechRate: undefined,
                          voicePitch: undefined,
                        })
                      }
                      title={t.cueResetCadence}
                      className="self-end sm:self-center p-1 text-slate-400 hover:text-slate-100 rounded transition-colors shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : activeTab === "raw" ? (
        <div className="flex-1 flex flex-col overflow-hidden p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setRawView("translated")}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  rawView === "translated"
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Translated .SRT
              </button>
              <button
                type="button"
                onClick={() => setRawView("original")}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  rawView === "original"
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Original .SRT
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopySrt}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0B0E14] border border-slate-700 hover:border-slate-500 text-slate-200 rounded-lg transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
              {jobId && (
                <a
                  href={`/api/dub/download/${jobId}/${
                    rawView === "translated" ? "translated-srt" : "original-srt"
                  }`}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0B0E14] border border-slate-700 hover:border-slate-500 text-slate-200 rounded-lg transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  .SRT
                </a>
              )}
            </div>
          </div>

          <pre className="flex-1 overflow-y-auto p-4 bg-[#0B0E14] border border-slate-800 rounded-lg text-xs font-mono text-slate-300 leading-relaxed whitespace-pre-wrap">
            {rawView === "translated"
              ? translatedSrt || "Translation in progress..."
              : originalSrt}
          </pre>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-2 font-medium">#</th>
                <th className="py-2 px-2 font-medium">Window</th>
                <th className="py-2 px-2 font-medium text-right">Slot</th>
                <th className="py-2 px-2 font-medium text-right">TTS Audio</th>
                <th className="py-2 px-2 font-medium text-right">{t.cueRateLabel} / {t.cuePitchLabel}</th>
                <th className="py-2 pl-2 font-medium text-right">Tempo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {cues.map((cue) => {
                const slotSec = ((cue.endMs - cue.startMs) / 1000).toFixed(2);
                const actualSec = cue.actualSpeechMs
                  ? (cue.actualSpeechMs / 1000).toFixed(2)
                  : "—";
                const r = cue.speechRate ?? settings.speechRate;
                const p = cue.voicePitch ?? settings.voicePitch;
                return (
                  <tr
                    key={cue.index}
                    onClick={() => onSeek(cue.startMs)}
                    className="hover:bg-slate-800/40 cursor-pointer text-slate-300"
                  >
                    <td className="py-2.5 pr-2 text-slate-400">{cue.index}</td>
                    <td className="py-2.5 px-2">{cue.startTime.slice(0, 8)}</td>
                    <td className="py-2.5 px-2 text-right">{slotSec}s</td>
                    <td className="py-2.5 px-2 text-right">
                      {actualSec === "—" ? "—" : `${actualSec}s`}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-400">
                      {r.toFixed(2)}x / {p > 0 ? `+${p.toFixed(1)}` : p.toFixed(1)}st
                    </td>
                    <td className="py-2.5 pl-2 text-right text-blue-400">
                      {cue.tempoApplied ? `${cue.tempoApplied.toFixed(2)}x` : "1.00x"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
