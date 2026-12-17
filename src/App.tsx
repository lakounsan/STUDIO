import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Upload,
  Settings,
  Play,
  Square,
  Download,
  Film,
  Captions,
  AlertCircle,
  Loader2,
  Music2,
  FileText,
  SlidersHorizontal,
  Languages,
} from "lucide-react";
import {
  DEFAULT_SETTINGS,
  TARGET_LANGUAGES,
  type DubbingSettings,
  type DubJobSnapshot,
  type PronunciationEntry,
  type SubtitleCue,
  type VideoMetadata,
} from "./types/dubbing";
import { UI_COPY } from "./i18n/labels";
import { SettingsModal } from "./components/SettingsModal";
import { AudioMixerDrawer } from "./components/AudioMixerDrawer";
import { BatchTranslationModal } from "./components/BatchTranslationModal";
import { TimelineTrack } from "./components/TimelineTrack";
import { SubtitleInspector } from "./components/SubtitleInspector";
import { fetchApiJson } from "./utils/api";

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
    seconds
  ).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

const GLOSSARY_STORAGE_KEY = "dubcraft_pronunciation_glossary_v1";

function loadSavedGlossary(): PronunciationEntry[] {
  try {
    const raw = localStorage.getItem(GLOSSARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [settings, setSettings] = useState<DubbingSettings>(() => ({
    ...DEFAULT_SETTINGS,
    pronunciationGlossary: loadSavedGlossary(),
  }));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [batchPreviewOpen, setBatchPreviewOpen] = useState(false);

  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [job, setJob] = useState<DubJobSnapshot | null>(null);
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [previewMode, setPreviewMode] = useState<"original" | "dubbed">("original");
  const [showOverlaySubtitles, setShowOverlaySubtitles] = useState(true);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [hasTimingEdits, setHasTimingEdits] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sseRef = useRef<EventSource | null>(null);
  const studioRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  const t = UI_COPY[settings.uiLanguage];

  const isRunning =
    job?.stage === "extract_srt" ||
    job?.stage === "translate_srt" ||
    job?.stage === "synthesize_tts" ||
    job?.stage === "mix_export";

  const activeLangMeta = useMemo(
    () =>
      TARGET_LANGUAGES.find((l) => l.code === settings.targetLanguage) ||
      TARGET_LANGUAGES[0],
    [settings.targetLanguage]
  );

  const activeVoiceLabel = useMemo(() => {
    if (settings.ttsEngine === "gemini_tts") {
      return `${settings.geminiVoiceName} (Studio)`;
    }
    return (
      activeLangMeta.voices.find((v) => v.id === settings.voiceId)?.label.split(" ")[0] ||
      settings.voiceId
    );
  }, [activeLangMeta, settings.geminiVoiceName, settings.ttsEngine, settings.voiceId]);

  useEffect(() => {
    try {
      localStorage.setItem(
        GLOSSARY_STORAGE_KEY,
        JSON.stringify(settings.pronunciationGlossary || [])
      );
    } catch {
      // ignore storage quota errors
    }
  }, [settings.pronunciationGlossary]);

  useEffect(() => {
    return () => {
      sseRef.current?.close();
    };
  }, []);

  const attachJobStream = (jobId: string) => {
    sseRef.current?.close();
    const es = new EventSource(`/api/dub/events/${jobId}`);
    sseRef.current = es;

    es.onmessage = (evt) => {
      try {
        const snap = JSON.parse(evt.data) as DubJobSnapshot;
        setJob(snap);
        if (snap.cues && snap.cues.length > 0) {
          setCues(snap.cues);
        }
        if (snap.stage === "completed") {
          setPreviewMode("dubbed");
          es.close();
        } else if (snap.stage === "stopped" || snap.stage === "error") {
          if (snap.stage === "error" && snap.error) {
            setErrorBanner(snap.error);
          }
          es.close();
        }
      } catch {
        // ignore parse glitch
      }
    };

    es.onerror = () => {
      // SSE reconnects or closes cleanly once completed
    };
  };

  const handleVideoFile = async (file: File) => {
    setErrorBanner(null);
    setUploading(true);
    setUploadProgress(0);
    sseRef.current?.close();
    setJob(null);
    setCues([]);
    setHasTimingEdits(false);
    setPreviewMode("original");
    setCurrentTimeMs(0);

    try {
      const CHUNK_SIZE = Math.floor(1.5 * 1024 * 1024); // 1.5 MB FormData chunks pass all reverse proxies cleanly

      if (file.size <= CHUNK_SIZE) {
        const formData = new FormData();
        formData.append("video", file);
        const data = await fetchApiJson<VideoMetadata>(
          "/api/dub/upload",
          { method: "POST", body: formData },
          "Failed to import video."
        );
        setUploadProgress(100);
        setVideoMeta(data);
      } else {
        const initData = await fetchApiJson<{ videoId: string }>(
          "/api/dub/upload/init",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: file.name, fileSize: file.size }),
          },
          "Failed to initialize video upload."
        );

        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        for (let i = 0; i < totalChunks; i++) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(file.size, start + CHUNK_SIZE);
          const chunkForm = new FormData();
          chunkForm.append("chunk", file.slice(start, end), `chunk_${i}.bin`);

          await fetchApiJson<{ ok: boolean }>(
            `/api/dub/upload/chunk/${initData.videoId}?index=${i}`,
            {
              method: "POST",
              body: chunkForm,
            },
            `Failed to upload video chunk ${i + 1} of ${totalChunks}.`,
            3
          );
          setUploadProgress(Math.min(95, Math.round(((i + 1) / totalChunks) * 95)));
        }

        const meta = await fetchApiJson<VideoMetadata>(
          `/api/dub/upload/complete/${initData.videoId}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: file.name, fileSize: file.size }),
          },
          "Failed to inspect uploaded video."
        );
        setUploadProgress(100);
        setVideoMeta(meta);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to import video.");
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleStart = async () => {
    if (!videoMeta || isRunning) return;
    setErrorBanner(null);
    setHasTimingEdits(false);
    setPreviewMode("original");

    try {
      const data = await fetchApiJson<{ jobId: string; snapshot: DubJobSnapshot }>(
        "/api/dub/start",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ videoId: videoMeta.videoId, settings }),
        },
        "Failed to start dubbing pipeline."
      );
      setJob(data.snapshot);
      attachJobStream(data.jobId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to start dubbing.");
    }
  };

  const handleStop = async () => {
    if (!job?.jobId) return;
    try {
      const data = await fetchApiJson<{ snapshot?: DubJobSnapshot }>(
        `/api/dub/stop/${job.jobId}`,
        { method: "POST" },
        "Failed to stop job.",
        0
      );
      if (data.snapshot) {
        setJob(data.snapshot);
      }
      sseRef.current?.close();
    } catch {
      sseRef.current?.close();
    }
  };

  const handleApplyRemix = async () => {
    if (!videoMeta || cues.length === 0 || isRunning) return;
    setErrorBanner(null);
    setHasTimingEdits(false);

    try {
      const data = await fetchApiJson<{ jobId: string; snapshot: DubJobSnapshot }>(
        "/api/dub/remix",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoId: videoMeta.videoId,
            cues,
            settings,
          }),
        },
        "Failed to re-render MP4."
      );
      setJob(data.snapshot);
      attachJobStream(data.jobId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to re-render MP4.");
    }
  };

  const handleApplyAudioMix = async () => {
    if (!videoMeta || cues.length === 0 || isRunning) return;
    setErrorBanner(null);

    try {
      const data = await fetchApiJson<{ jobId: string; snapshot: DubJobSnapshot }>(
        "/api/dub/remix-audio",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoId: videoMeta.videoId,
            cues,
            settings,
          }),
        },
        "Failed to apply audio mix."
      );
      setJob(data.snapshot);
      attachJobStream(data.jobId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to apply audio mix.");
    }
  };

  const handleSeek = (ms: number) => {
    setCurrentTimeMs(ms);
    if (videoRef.current) {
      videoRef.current.currentTime = ms / 1000;
    }
  };

  const handleUpdateCueText = (index: number, newTranslatedText: string) => {
    setCues((prev) =>
      prev.map((c) => (c.index === index ? { ...c, translatedText: newTranslatedText } : c))
    );
  };

  const handleUpdateCueProsody = (
    index: number,
    patch: Partial<
      Pick<SubtitleCue, "speechRate" | "voicePitch" | "actualSpeechMs" | "tempoApplied" | "audioReady">
    >
  ) => {
    setCues((prev) => prev.map((c) => (c.index === index ? { ...c, ...patch } : c)));
  };

  const handleUpdateCueTiming = (index: number, startMs: number, endMs: number) => {
    setHasTimingEdits(true);
    setCues((prev) =>
      prev.map((c) =>
        c.index === index
          ? {
              ...c,
              startMs,
              endMs,
              startTime: formatSrtTimestamp(startMs),
              endTime: formatSrtTimestamp(endMs),
            }
          : c
      )
    );
  };

  const handleUpdateGlossary = (nextGlossary: PronunciationEntry[]) => {
    setSettings((prev) => ({
      ...prev,
      pronunciationGlossary: nextGlossary,
    }));
  };

  const handleCuesLoadedFromBatch = (loadedCues: SubtitleCue[]) => {
    setCues(loadedCues);
    setHasTimingEdits(false);
  };

  const handleApplyBatchLanguage = async (
    langCode: string,
    voiceId: string,
    translationsByIndex: Record<number, string>,
    renderImmediately: boolean
  ) => {
    const nextSettings: DubbingSettings = {
      ...settings,
      targetLanguage: langCode,
      voiceId,
    };
    const nextCues: SubtitleCue[] = cues.map((cue) => ({
      ...cue,
      translatedText: translationsByIndex[cue.index] ?? cue.translatedText,
      audioReady: false,
    }));

    setSettings(nextSettings);
    setCues(nextCues);

    if (renderImmediately && videoMeta && nextCues.length > 0 && !isRunning) {
      setErrorBanner(null);
      setHasTimingEdits(false);
      try {
        const data = await fetchApiJson<{ jobId: string; snapshot: DubJobSnapshot }>(
          "/api/dub/remix",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              videoId: videoMeta.videoId,
              cues: nextCues,
              settings: nextSettings,
            }),
          },
          "Failed to render selected language to MP4."
        );
        setJob(data.snapshot);
        attachJobStream(data.jobId);
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to render selected language to MP4."
        );
      }
    }
  };

  const activeCue = useMemo(
    () => cues.find((c) => currentTimeMs >= c.startMs && currentTimeMs <= c.endMs) || null,
    [cues, currentTimeMs]
  );

  const videoSrc =
    previewMode === "dubbed" && job?.dubbedVideoUrl
      ? job.dubbedVideoUrl
      : videoMeta?.previewUrl;

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.mkv,.avi"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleVideoFile(f);
          e.target.value = "";
        }}
      />

      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="h-14 px-6 border-b border-slate-800/90 bg-[#0B0E14] flex items-center justify-between gap-8 sticky top-0 z-30">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          className="text-lg font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          DUBBER STUDIOS
        </a>

        {/* Zone 2: 4 concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
          <button
            type="button"
            onClick={() => studioRef.current?.scrollIntoView({ behavior: "smooth" })}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navStudio}
          </button>
          <button
            type="button"
            onClick={() => inspectorRef.current?.scrollIntoView({ behavior: "smooth" })}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navSubtitles}
          </button>
          <button
            type="button"
            onClick={() => setMixerOpen(true)}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navMix}
          </button>
          <button
            type="button"
            onClick={() => exportRef.current?.scrollIntoView({ behavior: "smooth" })}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navExport}
          </button>
        </nav>

        {/* Zone 3: 1 Primary CTA */}
        <div className="shrink-0">
          <button
            type="button"
            disabled={uploading || isRunning}
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <Upload className="w-3.5 h-3.5" />
            {videoMeta ? t.replaceVideo : t.importVideo}
          </button>
        </div>
      </header>

      {/* Studio Transport & Control Bar */}
      <div
        ref={studioRef}
        className="border-b border-slate-800/80 bg-[#0E131D] px-6 py-3.5"
      >
        <div className="max-w-[1400px] mx-auto flex flex-wrap items-center justify-between gap-4">
          {/* Primary Requested Controls: Import Video, Setting, Start, Stop */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={uploading || isRunning}
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 text-sm font-medium bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
              ) : (
                <Upload className="w-4 h-4 text-blue-400" />
              )}
              {uploading && uploadProgress !== null ? `${t.importVideo} (${uploadProgress}%)` : t.importVideo}
            </button>

            <button
              type="button"
              disabled={isRunning}
              onClick={() => setSettingsOpen(true)}
              className="px-4 py-2 text-sm font-medium bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 disabled:opacity-50"
            >
              <Settings className="w-4 h-4 text-slate-300" />
              {t.settings}
            </button>

            <button
              type="button"
              disabled={isRunning}
              onClick={() => setMixerOpen(true)}
              className="px-4 py-2 text-sm font-medium bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 disabled:opacity-50"
            >
              <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
              {t.audioMixerBtn}
            </button>

            <button
              type="button"
              disabled={isRunning}
              onClick={() => setBatchPreviewOpen(true)}
              className="px-4 py-2 text-sm font-medium bg-[#161C28] hover:bg-slate-800 border border-slate-700/80 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 disabled:opacity-50"
            >
              <Languages className="w-4 h-4 text-blue-400" />
              {t.batchCompareBtn}
            </button>

            <button
              type="button"
              disabled={!videoMeta || uploading || isRunning}
              onClick={handleStart}
              className="px-5 py-2 text-sm font-semibold bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              {isRunning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
              {t.start}
            </button>

            <button
              type="button"
              disabled={!isRunning}
              onClick={handleStop}
              className="px-4 py-2 text-sm font-semibold bg-red-600/90 hover:bg-red-500 disabled:bg-[#161C28] disabled:text-slate-600 disabled:border-slate-800 border border-red-500/50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              {t.stop}
            </button>
          </div>

          {/* Quiet Unboxed Configuration Summary (Zero Pills) */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="text-slate-200 font-medium">
              {settings.uiLanguage === "km" ? activeLangMeta.nameKm : activeLangMeta.nameEn}
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeVoiceLabel}</span>
            <span aria-hidden="true">·</span>
            <span>
              {settings.audioMode === "preserve_bgm"
                ? settings.uiLanguage === "km"
                  ? "រក្សាភ្លេង Background"
                  : "Keep Music & SFX"
                : settings.uiLanguage === "km"
                ? "បិទសំឡេងដើម (Mute)"
                : "Mute Original"}
            </span>
            {videoMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {videoMeta.width}×{videoMeta.height} · {formatDuration(videoMeta.durationMs)}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-6 py-6 space-y-5">
        {/* Error Banner */}
        {errorBanner && (
          <div className="p-4 bg-red-950/40 border border-red-800/80 rounded-xl flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div className="text-sm text-red-200">{errorBanner}</div>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-xs text-red-300 hover:text-white whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Job Progress Bar */}
        {job && (
          <div className="bg-[#121722] border border-slate-800 rounded-xl px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">
                {settings.uiLanguage === "km" ? job.messageKm : job.message}
              </span>
              <span className="font-mono tabular-nums text-slate-200 font-medium">
                {job.progress}%
              </span>
            </div>
            <div className="h-1.5 w-full bg-[#0B0E14] rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  job.stage === "error"
                    ? "bg-red-500"
                    : job.stage === "stopped"
                    ? "bg-amber-500"
                    : job.stage === "completed"
                    ? "bg-emerald-500"
                    : "bg-blue-500"
                }`}
                style={{ width: `${job.progress}%` }}
              />
            </div>
          </div>
        )}

        {/* 2-Column Production Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Column: Video Preview, Timeline & Downloads */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            {/* Video Preview Stage */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleVideoFile(f);
              }}
              className={`bg-[#121722] border rounded-xl overflow-hidden flex flex-col transition-colors ${
                dragOver ? "border-blue-500 bg-blue-950/20" : "border-slate-800"
              }`}
            >
              {/* Player Top Strip */}
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800">
                <div className="flex items-center gap-2 text-xs text-slate-300 truncate">
                  <Film className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="truncate font-medium">
                    {videoMeta ? videoMeta.filename : "No video loaded"}
                  </span>
                  {videoMeta && (
                    <span className="text-slate-500 font-mono tabular-nums shrink-0">
                      ({formatFileSize(videoMeta.fileSize)})
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {cues.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowOverlaySubtitles((v) => !v)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                        showOverlaySubtitles
                          ? "bg-slate-800 border-slate-700 text-slate-100"
                          : "bg-transparent border-slate-800 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <Captions className="w-3.5 h-3.5" />
                      {t.subtitleOverlay}
                    </button>
                  )}

                  {job?.dubbedVideoUrl && (
                    <div className="flex items-center gap-1 p-0.5 bg-[#0B0E14] border border-slate-800 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setPreviewMode("original")}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          previewMode === "original"
                            ? "bg-slate-800 text-slate-100"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {t.originalVideo}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode("dubbed")}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          previewMode === "dubbed"
                            ? "bg-blue-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {t.dubbedMp4}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Video Viewport or Empty Import Dropzone */}
              {!videoMeta ? (
                <div className="aspect-video flex flex-col items-center justify-center p-8 text-center">
                  <div className="w-14 h-14 rounded-xl bg-[#0B0E14] border border-slate-800 flex items-center justify-center mb-4">
                    {uploading ? (
                      <Loader2 className="w-6 h-6 text-blue-400 animate-spin" />
                    ) : (
                      <Upload className="w-6 h-6 text-blue-400" />
                    )}
                  </div>
                  <h1 className="text-lg font-semibold text-slate-100 text-balance">
                    {t.dropTitle}
                  </h1>
                  <p className="text-sm text-slate-400 mt-1.5 max-w-md">{t.dropSubtitle}</p>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-5 px-5 py-2.5 text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors"
                  >
                    {t.importVideo}
                  </button>
                  <p className="text-xs text-slate-500 mt-5 max-w-lg leading-relaxed">
                    {t.dropHint}
                  </p>
                </div>
              ) : (
                <div className="relative aspect-video bg-black flex items-center justify-center">
                  <video
                    ref={videoRef}
                    key={videoSrc}
                    src={videoSrc}
                    controls
                    onTimeUpdate={(e) =>
                      setCurrentTimeMs(Math.round(e.currentTarget.currentTime * 1000))
                    }
                    className="w-full h-full object-contain"
                  />

                  {/* Live Subtitle Scrim Overlay */}
                  {showOverlaySubtitles && activeCue && (
                    <div className="pointer-events-none absolute bottom-12 inset-x-6 flex justify-center">
                      <div className="px-4 py-2 rounded-lg bg-black/80 text-white text-sm sm:text-base font-medium text-center max-w-xl leading-snug shadow-lg">
                        {previewMode === "dubbed"
                          ? activeCue.translatedText || activeCue.originalText
                          : activeCue.originalText}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Multi-Track Waveform & Cue Timeline */}
            <TimelineTrack
              durationMs={videoMeta?.durationMs || 60000}
              currentTimeMs={currentTimeMs}
              waveformPeaks={videoMeta?.waveformPeaks || []}
              cues={cues}
              audioMode={settings.audioMode}
              uiLanguage={settings.uiLanguage}
              isBusy={Boolean(isRunning)}
              hasTimingEdits={hasTimingEdits}
              onSeek={handleSeek}
              onUpdateCueTiming={handleUpdateCueTiming}
              onApplyTimingRemix={handleApplyRemix}
            />

            {/* Export & Download Bar */}
            <div
              ref={exportRef}
              className="bg-[#121722] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex flex-wrap items-center gap-2.5">
                {job?.dubbedVideoUrl && job.jobId ? (
                  <a
                    href={`/api/dub/download/${job.jobId}/mp4`}
                    className="px-4 py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    {t.downloadMp4}
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="px-4 py-2 text-sm font-medium bg-[#0B0E14] border border-slate-800 text-slate-500 rounded-lg flex items-center gap-2 whitespace-nowrap cursor-not-allowed"
                  >
                    <Download className="w-4 h-4" />
                    {t.downloadMp4}
                  </button>
                )}

                {job?.originalSrt && job.jobId && (
                  <a
                    href={`/api/dub/download/${job.jobId}/original-srt`}
                    className="px-3.5 py-2 text-xs font-medium bg-[#0B0E14] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    {t.downloadOrigSrt}
                  </a>
                )}

                {job?.translatedSrt && job.jobId && (
                  <a
                    href={`/api/dub/download/${job.jobId}/translated-srt`}
                    className="px-3.5 py-2 text-xs font-medium bg-[#0B0E14] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-400" />
                    {t.downloadTransSrt}
                  </a>
                )}

                {job?.backgroundAudioUrl && job.jobId && (
                  <a
                    href={`/api/dub/download/${job.jobId}/background-wav`}
                    className="px-3.5 py-2 text-xs font-medium bg-[#0B0E14] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Music2 className="w-3.5 h-3.5 text-emerald-400" />
                    {t.downloadBgWav}
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Subtitle & Timing Inspector */}
          <div ref={inspectorRef} className="lg:col-span-5">
            <SubtitleInspector
              videoId={videoMeta?.videoId || null}
              jobId={job?.jobId || null}
              cues={cues}
              originalSrt={
                cues.length > 0
                  ? cues
                      .map(
                        (c, i) =>
                          `${i + 1}\n${c.startTime} --> ${c.endTime}\n${c.originalText}`
                      )
                      .join("\n\n")
                  : job?.originalSrt || ""
              }
              translatedSrt={
                cues.length > 0
                  ? cues
                      .map(
                        (c, i) =>
                          `${i + 1}\n${c.startTime} --> ${c.endTime}\n${
                            c.translatedText || c.originalText
                          }`
                      )
                      .join("\n\n")
                  : job?.translatedSrt || ""
              }
              currentTimeMs={currentTimeMs}
              uiLanguage={settings.uiLanguage}
              settings={settings}
              isBusy={Boolean(isRunning)}
              onUpdateCueText={handleUpdateCueText}
              onUpdateCueProsody={handleUpdateCueProsody}
              onUpdateGlossary={handleUpdateGlossary}
              onSeek={handleSeek}
              onApplyRemix={handleApplyRemix}
            />
          </div>
        </div>
      </main>

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Advanced Audio Mixing Drawer */}
      <AudioMixerDrawer
        open={mixerOpen}
        settings={settings}
        canInstantRemix={Boolean(videoMeta && cues.length > 0)}
        isBusy={Boolean(isRunning)}
        onChange={setSettings}
        onApplyMix={handleApplyAudioMix}
        onClose={() => setMixerOpen(false)}
      />

      {/* Side-by-Side Multi-Language Batch Translation Preview */}
      <BatchTranslationModal
        open={batchPreviewOpen}
        videoMeta={videoMeta}
        cues={cues}
        settings={settings}
        isBusy={Boolean(isRunning)}
        onClose={() => setBatchPreviewOpen(false)}
        onSeek={handleSeek}
        onCuesLoaded={handleCuesLoadedFromBatch}
        onApplyLanguage={handleApplyBatchLanguage}
      />
      <footer className="border-t border-slate-800/80 px-6 py-4 text-center text-xs text-slate-500">
        © 2027 Development by <a className="text-slate-300 hover:text-white" href="https://t.me/kim_san145" target="_blank" rel="noreferrer">KIMSAN</a>
      </footer>
    </div>
  );
}
