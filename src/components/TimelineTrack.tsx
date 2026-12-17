import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ArrowLeftToLine,
  ArrowRightToLine,
} from "lucide-react";
import type { AudioMode, SubtitleCue, UILanguage } from "../types/dubbing";
import { UI_COPY } from "../i18n/labels";

interface TimelineTrackProps {
  durationMs: number;
  currentTimeMs: number;
  waveformPeaks: number[];
  cues: SubtitleCue[];
  audioMode: AudioMode;
  uiLanguage: UILanguage;
  isBusy?: boolean;
  hasTimingEdits?: boolean;
  onSeek: (ms: number) => void;
  onUpdateCueTiming?: (index: number, startMs: number, endMs: number) => void;
  onApplyTimingRemix?: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 16;
const FRAME_MS = 33; // ~1 frame @ 30fps
const MIN_CUE_MS = 250;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function formatPreciseClock(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const min = Math.floor(safe / 60000);
  const sec = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(millis).padStart(
    3,
    "0"
  )}`;
}

function formatRulerTick(ms: number, showTenths: boolean): string {
  const safe = Math.max(0, Math.round(ms));
  const min = Math.floor(safe / 60000);
  const sec = Math.floor((safe % 60000) / 1000);
  if (showTenths) {
    const tenths = Math.floor((safe % 1000) / 100);
    return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${tenths}`;
  }
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

interface CueDragState {
  cueIndex: number;
  mode: "move" | "trim-start" | "trim-end";
  originClientX: number;
  origStartMs: number;
  origEndMs: number;
  minStartMs: number;
  maxEndMs: number;
  currentStartMs: number;
  currentEndMs: number;
  moved: boolean;
}

export const TimelineTrack: React.FC<TimelineTrackProps> = ({
  durationMs,
  currentTimeMs,
  waveformPeaks,
  cues,
  audioMode,
  uiLanguage,
  isBusy = false,
  hasTimingEdits = false,
  onSeek,
  onUpdateCueTiming,
  onApplyTimingRemix,
}) => {
  const t = UI_COPY[uiLanguage];
  const safeDuration = Math.max(1000, durationMs);
  const playheadPct = clamp((currentTimeMs / safeDuration) * 100, 0, 100);

  const [zoom, setZoom] = useState(1);
  const [viewportWidth, setViewportWidth] = useState(640);
  const [selectedCueIndex, setSelectedCueIndex] = useState<number | null>(null);
  const [activeDrag, setActiveDrag] = useState<CueDragState | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pendingScrollLeftRef = useRef<number | null>(null);
  const dragRef = useRef<CueDragState | null>(null);
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    anchorViewportX: number;
  } | null>(null);

  // Clear selection if cues list resets or no longer contains selected cue
  useEffect(() => {
    if (selectedCueIndex !== null && !cues.some((c) => c.index === selectedCueIndex)) {
      setSelectedCueIndex(null);
    }
  }, [cues, selectedCueIndex]);

  // Reset zoom to 1x when video duration changes significantly (new upload)
  useEffect(() => {
    setZoom(1);
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = 0;
    }
  }, [durationMs]);

  // Track viewport width for adaptive ruler ticks
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Apply anchored scroll position synchronously after zoom renders
  useLayoutEffect(() => {
    if (pendingScrollLeftRef.current !== null && scrollRef.current) {
      scrollRef.current.scrollLeft = pendingScrollLeftRef.current;
      pendingScrollLeftRef.current = null;
    }
  }, [zoom]);

  const applyZoom = useCallback(
    (nextZoomRaw: number, anchorViewportX?: number) => {
      const nextZoom = Number(clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM).toFixed(2));
      const prevZoom = zoomRef.current;
      if (Math.abs(nextZoom - prevZoom) < 0.005) return;

      const scrollEl = scrollRef.current;
      if (scrollEl && scrollEl.clientWidth > 0) {
        const vw = scrollEl.clientWidth;
        const prevContentW = vw * prevZoom;
        const nextContentW = vw * nextZoom;

        let anchorX = anchorViewportX;
        if (anchorX === undefined) {
          // Anchor around playhead if visible, otherwise viewport center
          const playheadX = (currentTimeMs / safeDuration) * prevContentW - scrollEl.scrollLeft;
          anchorX = playheadX >= 0 && playheadX <= vw ? playheadX : vw / 2;
        }

        const timeRatio = clamp((scrollEl.scrollLeft + anchorX) / prevContentW, 0, 1);
        const targetScroll = clamp(timeRatio * nextContentW - anchorX, 0, Math.max(0, nextContentW - vw));
        pendingScrollLeftRef.current = targetScroll;
      }

      setZoom(nextZoom);
    },
    [currentTimeMs, safeDuration]
  );

  // Non-passive wheel (trackpad pinch / Ctrl+scroll) & touch pinch-to-zoom listeners
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const anchorX = e.clientX - rect.left;
        const factor = Math.exp(-e.deltaY * 0.0045);
        applyZoom(zoomRef.current * factor, anchorX);
      }
    };

    const getTouchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const rect = el.getBoundingClientRect();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        pinchRef.current = {
          startDist: Math.max(10, dist),
          startZoom: zoomRef.current,
          anchorViewportX: midX,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const scale = dist / pinchRef.current.startDist;
        applyZoom(pinchRef.current.startZoom * scale, midX);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchRef.current = null;
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [applyZoom]);

  const centerOnPlayhead = () => {
    const el = scrollRef.current;
    if (!el) return;
    const contentW = el.clientWidth * zoom;
    const playheadPx = (currentTimeMs / safeDuration) * contentW;
    el.scrollTo({
      left: clamp(playheadPx - el.clientWidth / 2, 0, Math.max(0, contentW - el.clientWidth)),
      behavior: "smooth",
    });
  };

  // Adaptive timecode ruler ticks based on current zoomed pixel density
  const rulerTicks = useMemo(() => {
    const contentWidth = Math.max(300, viewportWidth * zoom);
    const pxPerSec = contentWidth / (safeDuration / 1000);

    const stepLadderMs = [100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000];
    let majorStepMs = stepLadderMs[stepLadderMs.length - 1];
    for (const candidate of stepLadderMs) {
      if ((candidate / 1000) * pxPerSec >= 76) {
        majorStepMs = candidate;
        break;
      }
    }

    const minorDivs = majorStepMs >= 500 ? 4 : 2;
    const minorStepMs = majorStepMs / minorDivs;
    const showTenths = majorStepMs < 1000;

    const items: Array<{ ms: number; pct: number; major: boolean; label: string }> = [];
    const maxSteps = Math.ceil(safeDuration / minorStepMs);
    const stepCap = Math.min(maxSteps, 600);

    for (let i = 0; i <= stepCap; i++) {
      const ms = i * minorStepMs;
      if (ms > safeDuration + 1) break;
      const isMajor = i % minorDivs === 0;
      items.push({
        ms,
        pct: clamp((ms / safeDuration) * 100, 0, 100),
        major: isMajor,
        label: isMajor ? formatRulerTick(ms, showTenths) : "",
      });
    }
    return items;
  }, [viewportWidth, zoom, safeDuration]);

  // Seek helper from pointer clientX
  const seekAtClientX = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      onSeek(Math.round(ratio * safeDuration));
    },
    [onSeek, safeDuration]
  );

  // Playhead scrubbing via pointer drag on ruler/waveform
  const handleScrubStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || activeDrag) return;
    setScrubbing(true);
    seekAtClientX(e.clientX);
  };

  useEffect(() => {
    if (!scrubbing) return;
    const onMove = (e: PointerEvent) => {
      seekAtClientX(e.clientX);
    };
    const onUp = () => setScrubbing(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [scrubbing, seekAtClientX]);

  // Start dragging or trimming a cue block
  const startCueDrag = (
    e: React.PointerEvent,
    cue: SubtitleCue,
    mode: "move" | "trim-start" | "trim-end"
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;

    setSelectedCueIndex(cue.index);
    if (!onUpdateCueTiming || isBusy) {
      onSeek(cue.startMs);
      return;
    }

    const sortedIdx = cues.findIndex((c) => c.index === cue.index);
    const prevCue = sortedIdx > 0 ? cues[sortedIdx - 1] : null;
    const nextCue = sortedIdx >= 0 && sortedIdx + 1 < cues.length ? cues[sortedIdx + 1] : null;

    const initial: CueDragState = {
      cueIndex: cue.index,
      mode,
      originClientX: e.clientX,
      origStartMs: cue.startMs,
      origEndMs: cue.endMs,
      minStartMs: prevCue ? prevCue.endMs : 0,
      maxEndMs: nextCue ? nextCue.startMs : safeDuration,
      currentStartMs: cue.startMs,
      currentEndMs: cue.endMs,
      moved: false,
    };
    dragRef.current = initial;
    setActiveDrag(initial);
  };

  useEffect(() => {
    if (!activeDrag) return;

    const onPointerMove = (e: PointerEvent) => {
      const state = dragRef.current;
      const canvas = canvasRef.current;
      if (!state || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;

      const deltaPx = e.clientX - state.originClientX;
      if (!state.moved && Math.abs(deltaPx) < 3) return;

      const rawDeltaMs = (deltaPx / rect.width) * safeDuration;
      // Snap to 10ms increments for clean, repeatable precision
      const deltaMs = Math.round(rawDeltaMs / 10) * 10;

      let nextStart = state.origStartMs;
      let nextEnd = state.origEndMs;

      if (state.mode === "move") {
        const dur = state.origEndMs - state.origStartMs;
        const maxAllowedStart = Math.max(state.minStartMs, state.maxEndMs - dur);
        nextStart = clamp(state.origStartMs + deltaMs, state.minStartMs, maxAllowedStart);
        nextEnd = nextStart + dur;
      } else if (state.mode === "trim-start") {
        nextStart = clamp(state.origStartMs + deltaMs, state.minStartMs, state.origEndMs - MIN_CUE_MS);
        nextEnd = state.origEndMs;
      } else if (state.mode === "trim-end") {
        nextStart = state.origStartMs;
        nextEnd = clamp(state.origEndMs + deltaMs, state.origStartMs + MIN_CUE_MS, state.maxEndMs);
      }

      const updated: CueDragState = {
        ...state,
        currentStartMs: Math.round(nextStart),
        currentEndMs: Math.round(nextEnd),
        moved: true,
      };
      dragRef.current = updated;
      setActiveDrag(updated);
      onUpdateCueTiming?.(state.cueIndex, updated.currentStartMs, updated.currentEndMs);
    };

    const onPointerUp = () => {
      const state = dragRef.current;
      dragRef.current = null;
      setActiveDrag(null);
      if (state) {
        if (!state.moved) {
          onSeek(state.origStartMs);
        } else {
          onSeek(state.mode === "trim-end" ? state.currentEndMs : state.currentStartMs);
        }
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [activeDrag !== null, onSeek, onUpdateCueTiming, safeDuration]);

  const selectedCue = useMemo(
    () => (selectedCueIndex !== null ? cues.find((c) => c.index === selectedCueIndex) || null : null),
    [cues, selectedCueIndex]
  );

  const nudgeSelectedCue = (deltaMs: number) => {
    if (!selectedCue || !onUpdateCueTiming || isBusy) return;
    const sortedIdx = cues.findIndex((c) => c.index === selectedCue.index);
    const minStart = sortedIdx > 0 ? cues[sortedIdx - 1].endMs : 0;
    const maxEnd = sortedIdx >= 0 && sortedIdx + 1 < cues.length ? cues[sortedIdx + 1].startMs : safeDuration;
    const dur = selectedCue.endMs - selectedCue.startMs;
    const nextStart = clamp(selectedCue.startMs + deltaMs, minStart, Math.max(minStart, maxEnd - dur));
    const nextEnd = nextStart + dur;
    onUpdateCueTiming(selectedCue.index, Math.round(nextStart), Math.round(nextEnd));
    onSeek(Math.round(nextStart));
  };

  const snapSelectedEdgeToPlayhead = (edge: "start" | "end") => {
    if (!selectedCue || !onUpdateCueTiming || isBusy) return;
    const sortedIdx = cues.findIndex((c) => c.index === selectedCue.index);
    const minStart = sortedIdx > 0 ? cues[sortedIdx - 1].endMs : 0;
    const maxEnd = sortedIdx >= 0 && sortedIdx + 1 < cues.length ? cues[sortedIdx + 1].startMs : safeDuration;

    if (edge === "start") {
      const nextStart = clamp(currentTimeMs, minStart, selectedCue.endMs - MIN_CUE_MS);
      onUpdateCueTiming(selectedCue.index, Math.round(nextStart), selectedCue.endMs);
    } else {
      const nextEnd = clamp(currentTimeMs, selectedCue.startMs + MIN_CUE_MS, maxEnd);
      onUpdateCueTiming(selectedCue.index, selectedCue.startMs, Math.round(nextEnd));
    }
  };

  const peaks = waveformPeaks.length > 0 ? waveformPeaks : new Array(120).fill(0.15);

  return (
    <div className="bg-[#121722] border border-slate-800 rounded-xl p-4 space-y-3">
      {/* Top Toolbar: Precise Timecode + Zoom Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
          <span className="text-amber-300 font-semibold">{formatPreciseClock(currentTimeMs)}</span>
          <span className="text-slate-600">/</span>
          <span className="text-slate-400">{formatPreciseClock(safeDuration)}</span>

          {activeDrag && activeDrag.moved && (
            <span className="ml-2 text-[11px] text-blue-300 font-mono tabular-nums">
              #{activeDrag.cueIndex}: {formatPreciseClock(activeDrag.currentStartMs)} →{" "}
              {formatPreciseClock(activeDrag.currentEndMs)}
            </span>
          )}
        </div>

        {/* Zoom Controls + Apply Timing CTA */}
        <div className="flex flex-wrap items-center gap-2">
          {hasTimingEdits && cues.length > 0 && onApplyTimingRemix && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onApplyTimingRemix}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-md transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              {t.timelineApplyTiming}
            </button>
          )}

          <div
            className="flex items-center gap-1.5 px-2 py-1 bg-[#0B0E14] border border-slate-800 rounded-lg"
            title={t.timelineZoomHint}
          >
            <button
              type="button"
              onClick={() => applyZoom(zoom / 1.4)}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Zoom out"
              className="p-0.5 text-slate-400 hover:text-slate-100 disabled:opacity-35 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              aria-label={t.timelineZoomLabel}
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.25}
              value={zoom}
              onChange={(e) => applyZoom(Number(e.target.value))}
              className="w-20 sm:w-24 accent-blue-500 cursor-pointer h-1"
            />

            <button
              type="button"
              onClick={() => applyZoom(zoom * 1.4)}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in"
              className="p-0.5 text-slate-400 hover:text-slate-100 disabled:opacity-35 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            <span className="text-[11px] font-mono tabular-nums text-slate-300 w-9 text-right">
              {zoom.toFixed(1)}x
            </span>

            {zoom > 1.05 && (
              <>
                <div className="w-px h-3.5 bg-slate-800 mx-0.5" />
                <button
                  type="button"
                  onClick={centerOnPlayhead}
                  title={t.timelineSnapPlayhead}
                  className="p-0.5 text-slate-400 hover:text-amber-300 transition-colors"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyZoom(1)}
                  title={t.timelineFitView}
                  className="p-0.5 text-slate-400 hover:text-slate-100 transition-colors"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Fixed Track Metadata Header */}
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate">{t.trackOriginalBg}</span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-500 truncate">
            {audioMode === "preserve_bgm" ? t.bgmPreserved : t.bgmMuted}
          </span>
        </div>
        <span className="text-slate-500 hidden sm:inline shrink-0">{t.timelineZoomHint}</span>
      </div>

      {/* Horizontally Scrollable & Pinch-Zoomable Multi-Track Viewport */}
      <div
        ref={scrollRef}
        className="overflow-x-auto overflow-y-hidden pb-1 rounded-lg bg-[#0B0E14] border border-slate-800/90"
      >
        <div
          ref={canvasRef}
          style={{ width: `${zoom * 100}%` }}
          className="relative select-none min-w-full"
        >
          {/* Adaptive Frame-Accurate Timecode Ruler (Scrubbable) */}
          <div
            onPointerDown={handleScrubStart}
            className="relative h-6 border-b border-slate-800/90 bg-[#0E131D] cursor-ew-resize"
            title="Click or drag ruler to scrub playhead"
          >
            {rulerTicks.map((tick, idx) => (
              <div
                key={`${tick.ms}-${idx}`}
                style={{ left: `${tick.pct}%` }}
                className="absolute top-0 bottom-0 pointer-events-none"
              >
                <div
                  className={`w-px ${
                    tick.major ? "h-2.5 bg-slate-500/70" : "h-1.5 bg-slate-700/70"
                  }`}
                />
                {tick.major && tick.pct < 96 && (
                  <span className="absolute top-2 left-1 text-[10px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    {tick.label}
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Subtle Vertical Gridlines Across Tracks */}
          <div className="relative">
            <div className="pointer-events-none absolute inset-0 z-0">
              {rulerTicks
                .filter((tick) => tick.major && tick.pct > 0 && tick.pct < 100)
                .map((tick) => (
                  <div
                    key={`grid-${tick.ms}`}
                    style={{ left: `${tick.pct}%` }}
                    className="absolute top-0 bottom-0 w-px bg-slate-800/50"
                  />
                ))}
            </div>

            {/* Playhead Needle */}
            <div
              className="absolute -top-6 bottom-0 w-px bg-amber-400 z-30 pointer-events-none"
              style={{ left: `${playheadPct}%` }}
            >
              <div className="w-2.5 h-2.5 -ml-[4.5px] bg-amber-400 rotate-45 rounded-[1px]" />
            </div>

            {/* Track 1: Background Music / Original Waveform */}
            <div
              onPointerDown={handleScrubStart}
              className="relative z-10 h-12 px-1 flex items-center cursor-pointer border-b border-slate-800/70"
            >
              <svg
                viewBox={`0 0 ${peaks.length * 4} 44`}
                preserveAspectRatio="none"
                className="w-full h-10 overflow-visible pointer-events-none"
                aria-hidden="true"
              >
                {peaks.map((peak, idx) => {
                  const barH = Math.max(4, Math.round(peak * 38));
                  const y = (44 - barH) / 2;
                  return (
                    <rect
                      key={idx}
                      x={idx * 4 + 0.6}
                      y={y}
                      width={2.6}
                      height={barH}
                      rx={1.2}
                      className={
                        audioMode === "mute_original"
                          ? "fill-slate-700/45"
                          : "fill-emerald-500/60"
                      }
                    />
                  );
                })}
              </svg>
            </div>

            {/* Track 2: Interactive Dubbed Voice Cues (Drag & Trim Handles) */}
            <div
              onPointerDown={handleScrubStart}
              className="relative z-10 h-11 cursor-pointer"
            >
              {cues.map((cue) => {
                const leftPct = (cue.startMs / safeDuration) * 100;
                const widthPct = Math.max(
                  0.6,
                  ((cue.endMs - cue.startMs) / safeDuration) * 100
                );
                const isActive = currentTimeMs >= cue.startMs && currentTimeMs <= cue.endMs;
                const isSelected = selectedCueIndex === cue.index;
                const isDraggingThis = activeDrag?.cueIndex === cue.index;

                return (
                  <div
                    key={cue.index}
                    onPointerDown={(e) => startCueDrag(e, cue, "move")}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`#${cue.index} ${cue.startTime} → ${cue.endTime}: ${
                      cue.translatedText || cue.originalText
                    }`}
                    className={`group absolute top-1.5 bottom-1.5 rounded flex items-center overflow-hidden transition-colors touch-none ${
                      onUpdateCueTiming && !isBusy
                        ? "cursor-grab active:cursor-grabbing"
                        : "cursor-pointer"
                    } ${
                      isSelected || isDraggingThis
                        ? "bg-blue-600/80 text-white border border-blue-300 ring-1 ring-blue-400/50 z-20"
                        : isActive
                        ? "bg-blue-500/85 text-white border border-blue-400 z-10"
                        : cue.audioReady
                        ? "bg-blue-600/35 hover:bg-blue-500/55 text-blue-100 border border-blue-500/45"
                        : "bg-slate-700/50 hover:bg-slate-600/60 text-slate-300 border border-slate-600/45"
                    }`}
                  >
                    {/* Left Trim Handle */}
                    {onUpdateCueTiming && !isBusy && (
                      <div
                        onPointerDown={(e) => startCueDrag(e, cue, "trim-start")}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize z-20 flex items-center justify-center hover:bg-white/25"
                        title="Drag to adjust cue start"
                      >
                        <div className="w-0.5 h-3.5 rounded-full bg-white/50 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                    )}

                    {/* Cue Label */}
                    <div className="px-2 text-[10px] font-mono truncate pointer-events-none select-none w-full">
                      <span className="font-semibold">#{cue.index}</span>
                      {zoom >= 2.2 && (
                        <span className="ml-1.5 opacity-80 font-sans">
                          {cue.translatedText || cue.originalText}
                        </span>
                      )}
                    </div>

                    {/* Right Trim Handle */}
                    {onUpdateCueTiming && !isBusy && (
                      <div
                        onPointerDown={(e) => startCueDrag(e, cue, "trim-end")}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize z-20 flex items-center justify-center hover:bg-white/25"
                        title="Drag to adjust cue end"
                      >
                        <div className="w-0.5 h-3.5 rounded-full bg-white/50 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Strip: Track 2 Count OR Selected Cue Frame-Accurate Nudge Controls */}
      {selectedCue && onUpdateCueTiming ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono font-semibold text-blue-300">#{selectedCue.index}</span>
            <span className="font-mono tabular-nums text-slate-300">
              {formatPreciseClock(selectedCue.startMs)} → {formatPreciseClock(selectedCue.endMs)}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              ({((selectedCue.endMs - selectedCue.startMs) / 1000).toFixed(2)}s)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Snap Start / End to Playhead */}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => snapSelectedEdgeToPlayhead("start")}
              title={t.timelineSetStart}
              className="px-2 py-1 text-[11px] bg-[#0B0E14] hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-slate-300 rounded-md transition-colors flex items-center gap-1"
            >
              <ArrowLeftToLine className="w-3 h-3 text-amber-400" />
              <span className="hidden sm:inline">In</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => snapSelectedEdgeToPlayhead("end")}
              title={t.timelineSetEnd}
              className="px-2 py-1 text-[11px] bg-[#0B0E14] hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-slate-300 rounded-md transition-colors flex items-center gap-1"
            >
              <span className="hidden sm:inline">Out</span>
              <ArrowRightToLine className="w-3 h-3 text-amber-400" />
            </button>

            <div className="w-px h-4 bg-slate-800 mx-0.5" />

            {/* Frame & 100ms Nudge Buttons */}
            <div className="flex items-center gap-0.5 bg-[#0B0E14] border border-slate-800 rounded-md p-0.5 font-mono text-[11px]">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => nudgeSelectedCue(-100)}
                className="px-1.5 py-0.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded transition-colors disabled:opacity-40"
                title="-100ms"
              >
                -0.1s
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => nudgeSelectedCue(-FRAME_MS)}
                className="px-1.5 py-0.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors flex items-center disabled:opacity-40"
                title="-1 frame (-33ms)"
              >
                <ChevronLeft className="w-3 h-3" />
                1f
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => nudgeSelectedCue(FRAME_MS)}
                className="px-1.5 py-0.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors flex items-center disabled:opacity-40"
                title="+1 frame (+33ms)"
              >
                1f
                <ChevronRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => nudgeSelectedCue(100)}
                className="px-1.5 py-0.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded transition-colors disabled:opacity-40"
                title="+100ms"
              >
                +0.1s
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSelectedCueIndex(null)}
              aria-label="Clear cue selection"
              className="px-1.5 py-0.5 text-slate-500 hover:text-slate-200 transition-colors"
            >
              ×
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            {t.trackDubbedVoice}
            {cues.length > 0 && (
              <span className="text-slate-500 ml-2 hidden sm:inline">· {t.timelineDragHint}</span>
            )}
          </span>
          <span className="font-mono tabular-nums text-slate-500">{cues.length} cues</span>
        </div>
      )}
    </div>
  );
};
