import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import * as googleTTS from "google-tts-api";
import type {
  DubbingSettings,
  PronunciationCategory,
  PronunciationEntry,
  SubtitleCue,
  VideoMetadata,
  VoiceEffectPreset,
} from "../src/types/dubbing.ts";

// Render persistent disk is mounted at /var/data. Locally, use ./data unless
// DUB_STORAGE_DIR is explicitly configured. /tmp remains a safe fallback.
const JOBS_ROOT = path.resolve(
  process.env.DUB_STORAGE_DIR || (process.env.NODE_ENV === "production" ? "/tmp/dubcraft-studio" : "./data/dubcraft-studio")
);
fs.mkdirSync(JOBS_ROOT, { recursive: true });

// Lazy-initialized Gemini clients so server stays healthy even if key is added later
let _ai: GoogleGenAI | null = null;
let _ttsAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error(
      "GEMINI_API_KEY is not configured in environment secrets. Set GEMINI_API_KEY in Settings > Secrets to transcribe and translate video dialogue."
    );
  }
  if (!_ai) {
    _ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { "User-Agent": "aistudio-build" },
      },
    });
  }
  return _ai;
}

function getV1BetaAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY is not configured in environment secrets.");
  }
  if (!_ttsAi) {
    _ttsAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: { "User-Agent": "aistudio-build" },
      },
    });
  }
  return _ttsAi;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("ABORTED_BY_USER"));
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("ABORTED_BY_USER"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("ECONNRESET") ||
    msg.includes("fetch failed")
  );
}

async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  signal?: AbortSignal,
  maxAttempts = 4
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw new Error("ABORTED_BY_USER");
    try {
      return await operation();
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER")) {
        throw new Error("ABORTED_BY_USER");
      }
      lastErr = err;
      if (!isTransientGeminiError(err) || attempt === maxAttempts) {
        throw err;
      }
      const baseDelay = 1200 * Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * 400);
      await sleepWithAbort(baseDelay + jitter, signal);
    }
  }
  throw lastErr;
}

async function generateWithModelFallback<T>(
  models: string[],
  callModel: (model: string) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      return await withGeminiRetry(() => callModel(model), signal, i === 0 ? 3 : 2);
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER")) {
        throw new Error("ABORTED_BY_USER");
      }
      lastErr = err;
      const isLast = i === models.length - 1;
      if (isLast || !isTransientGeminiError(err)) {
        throw err;
      }
    }
  }
  throw lastErr;
}

export function getVideoDir(videoId: string): string {
  const safe = videoId.replace(/[^a-zA-Z0-9_-]/g, "");
  return path.join(JOBS_ROOT, safe);
}

export function ensureVideoDir(videoId: string): string {
  const dir = getVideoDir(videoId);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, "cues"), { recursive: true });
  return dir;
}

export function runProcess(
  cmd: string,
  args: string[],
  signal?: AbortSignal,
  registerProc?: (proc: ChildProcess) => void
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new Error("ABORTED_BY_USER"));
    }

    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    registerProc?.(proc);

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });

    const onAbort = () => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
      reject(new Error("ABORTED_BY_USER"));
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    proc.on("error", (err) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      reject(err);
    });

    proc.on("close", (code) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      if (signal?.aborted) {
        return reject(new Error("ABORTED_BY_USER"));
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-500)}`));
      }
    });
  });
}

export async function probeVideo(
  filePath: string,
  videoId: string,
  filename: string,
  fileSize: number
): Promise<VideoMetadata> {
  const { stdout } = await runProcess("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);

  const parsed = JSON.parse(stdout || "{}");
  const streams: Array<Record<string, unknown>> = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  const audioStream = streams.find((s) => s.codec_type === "audio");

  const durationSec = Number(parsed.format?.duration ?? videoStream?.duration ?? 0);
  const durationMs = Math.max(1000, Math.round(durationSec * 1000));
  const width = Number(videoStream?.width ?? 1280);
  const height = Number(videoStream?.height ?? 720);
  const hasAudio = Boolean(audioStream);
  const channels = Number(audioStream?.channels ?? 0);

  let waveformPeaks: number[] = [];
  if (hasAudio) {
    try {
      waveformPeaks = await extractWaveformPeaks(filePath, 120);
    } catch {
      waveformPeaks = new Array(120).fill(0.18);
    }
  } else {
    waveformPeaks = new Array(120).fill(0.04);
  }

  return {
    videoId,
    filename,
    fileSize,
    durationMs,
    width,
    height,
    hasAudio,
    channels,
    previewUrl: `/api/dub/media/${videoId}/input.mp4`,
    waveformPeaks,
  };
}

export async function extractWaveformPeaks(filePath: string, buckets = 120): Promise<number[]> {
  return new Promise((resolve) => {
    const proc = spawn("ffmpeg", [
      "-v",
      "error",
      "-i",
      filePath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "4000",
      "-f",
      "s16le",
      "pipe:1",
    ]);

    const chunks: Buffer[] = [];
    proc.stdout.on("data", (d: Buffer) => chunks.push(d));
    proc.on("close", () => {
      const pcm = Buffer.concat(chunks);
      const totalSamples = Math.floor(pcm.length / 2);
      if (totalSamples < buckets) {
        return resolve(new Array(buckets).fill(0.12));
      }
      const step = Math.floor(totalSamples / buckets);
      const peaks: number[] = [];
      let maxPeak = 0.01;
      for (let i = 0; i < buckets; i++) {
        let sumSq = 0;
        const start = i * step;
        const end = Math.min(totalSamples, start + step);
        const count = Math.max(1, end - start);
        for (let j = start; j < end; j++) {
          const sample = pcm.readInt16LE(j * 2) / 32768;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / count);
        if (rms > maxPeak) maxPeak = rms;
        peaks.push(rms);
      }
      resolve(peaks.map((p) => Number(Math.max(0.06, Math.min(1, p / maxPeak)).toFixed(3))));
    });
    proc.on("error", () => resolve(new Array(buckets).fill(0.15)));
  });
}

export function formatSrtTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
    seconds
  ).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function parseSrtTimestamp(ts: string): number {
  const match = ts.trim().match(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/);
  if (!match) return 0;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  const msStr = match[4].padEnd(3, "0").slice(0, 3);
  return h * 3600000 + m * 60000 + s * 1000 + Number(msStr);
}

export function parseSrtContent(srtText: string): SubtitleCue[] {
  const cleaned = srtText.replace(/\r\n/g, "\n").replace(/```[a-z]*\n?/gi, "").replace(/```/g, "").trim();
  const blocks = cleaned.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    let timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;

    const [rawStart, rawEnd] = lines[timeLineIdx].split("-->").map((s) => s.trim());
    const startMs = parseSrtTimestamp(rawStart);
    const endMs = Math.max(startMs + 400, parseSrtTimestamp(rawEnd));
    const textLines = lines.slice(timeLineIdx + 1).join(" ").trim();
    if (!textLines) continue;

    cues.push({
      index: cues.length + 1,
      startMs,
      endMs,
      startTime: formatSrtTime(startMs),
      endTime: formatSrtTime(endMs),
      originalText: textLines,
      translatedText: "",
    });
  }

  return cues;
}

export function buildSrtString(cues: SubtitleCue[], field: "originalText" | "translatedText"): string {
  return cues
    .map((cue, idx) => {
      const content = (cue[field] || cue.originalText || "").trim();
      return `${idx + 1}\n${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}\n${content}`;
    })
    .join("\n\n");
}

export function buildFrequencyFilterChain(
  settings: DubbingSettings | undefined,
  target: "pre_tts_dialogue" | "bgm_stem"
): string[] {
  if (!settings) return [];
  const filters: string[] = [];

  const hp = Math.max(20, Math.min(400, Number(settings.highPassHz ?? 20)));
  if (hp > 25) {
    filters.push(`highpass=f=${Math.round(hp)}`);
  }

  const lp = Math.max(2500, Math.min(16000, Number(settings.lowPassHz ?? 16000)));
  if (target === "pre_tts_dialogue") {
    // Extracted dialogue is resampled to 16kHz (Nyquist 8kHz), so apply lowpass below 7.6kHz
    if (lp < 7600) {
      filters.push(`lowpass=f=${Math.round(lp)}`);
    }
  } else if (lp < 15500) {
    filters.push(`lowpass=f=${Math.round(lp)}`);
  }

  if (settings.humFilter === "50hz" || settings.humFilter === "60hz") {
    const f0 = settings.humFilter === "50hz" ? 50 : 60;
    filters.push(
      `equalizer=f=${f0}:width_type=q:width=12:g=-28`,
      `equalizer=f=${f0 * 2}:width_type=q:width=12:g=-18`,
      `equalizer=f=${f0 * 3}:width_type=q:width=12:g=-10`
    );
  }

  if (target === "pre_tts_dialogue") {
    const vocalBoost = Math.max(0, Math.min(12, Number(settings.vocalBandBoost ?? 0)));
    if (vocalBoost > 0.25) {
      filters.push(
        `equalizer=f=1600:width_type=h:width=2200:g=${(vocalBoost * 0.65).toFixed(1)}`
      );
      if (vocalBoost >= 3) {
        filters.push(
          `equalizer=f=120:width_type=h:width=140:g=-${Math.min(10, vocalBoost).toFixed(1)}`
        );
      }
    }
  }

  return filters;
}

export async function extractAudioTrack(
  videoPath: string,
  outMp3Path: string,
  signal?: AbortSignal,
  registerProc?: (p: ChildProcess) => void,
  settings?: DubbingSettings
): Promise<void> {
  const preFilters = buildFrequencyFilterChain(settings, "pre_tts_dialogue");
  const args = ["-y", "-i", videoPath, "-vn"];
  if (preFilters.length > 0) {
    args.push("-af", preFilters.join(","));
  }
  args.push("-ac", "1", "-ar", "16000", "-b:a", "64k", outMp3Path);
  await runProcess("ffmpeg", args, signal, registerProc);
}

export async function extractBackgroundStem(
  videoPath: string,
  outWavPath: string,
  hasAudio: boolean,
  channels: number,
  durationMs: number,
  signal?: AbortSignal,
  registerProc?: (p: ChildProcess) => void
): Promise<void> {
  const durSec = Math.max(1, durationMs / 1000).toFixed(3);

  if (!hasAudio) {
    await runProcess(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", durSec, "-c:a", "pcm_s16le", outWavPath],
      signal,
      registerProc
    );
    return;
  }

  // Stereo center-channel vocal cancellation + bass preservation keeps background music & SFX while deleting center dialogue
  // Mono fallback uses speech-band notch attenuation (300Hz - 3200Hz)
  const audioFilter =
    channels >= 2
      ? "aformat=sample_rates=44100:channel_layouts=stereo,asplit=2[full][side];[full]lowpass=f=150,volume=0.55[bass];[side]pan=stereo|c0=c0-0.92*c1|c1=c1-0.92*c0,highpass=f=150,volume=0.88[sideclean];[bass][sideclean]amix=inputs=2:duration=first:normalize=0,equalizer=f=1300:width_type=h:width=1400:g=-5"
      : "aformat=sample_rates=44100:channel_layouts=stereo,equalizer=f=1100:width_type=h:width=1800:g=-14,equalizer=f=2700:width_type=h:width=1200:g=-10,volume=0.75";

  await runProcess(
    "ffmpeg",
    ["-y", "-i", videoPath, "-vn", "-af", audioFilter, "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", outWavPath],
    signal,
    registerProc
  );
}

export async function transcribeAudioToCues(
  mp3Path: string,
  durationMs: number,
  sourceLanguage: string,
  signal?: AbortSignal
): Promise<SubtitleCue[]> {
  if (signal?.aborted) throw new Error("ABORTED_BY_USER");

  const ai = getAiClient();
  const audioBytes = fs.readFileSync(mp3Path);
  const base64Audio = audioBytes.toString("base64");

  const langHint =
    sourceLanguage && sourceLanguage !== "auto"
      ? `The spoken language is ${sourceLanguage}.`
      : "Auto-detect the spoken language.";

  const audioPart = {
    inlineData: {
      mimeType: "audio/mp3",
      data: base64Audio,
    },
  };

  // Step 1A: Try gemini-3.5-transcribe on v1beta first; fall back cleanly to gemini-4-hydrogen / gemini-3.5-flash-lite multimodal audio
  let rawTranscript = "";
  try {
    const v1betaAi = getV1BetaAiClient();
    const transcribeRes = await withGeminiRetry(
      () =>
        v1betaAi.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
            parts: [
              audioPart,
              {
                text: `Transcribe every spoken dialogue line in this audio accurately into valid SRT subtitle format with exact timestamps (HH:MM:SS,mmm --> HH:MM:SS,mmm). ${langHint} Total audio duration is ${formatSrtTime(
                  durationMs
                )}. Keep each cue concise (1-2 sentences max, natural speech breaks). Output ONLY valid SRT blocks.`,
              },
            ],
          },
        }),
      signal,
      2
    );
    rawTranscript = (transcribeRes.text ?? "").trim();
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER")) {
      throw new Error("ABORTED_BY_USER");
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("404") && !msg.includes("NOT_FOUND") && !isTransientGeminiError(err)) {
      console.warn("Transcription primary call fell back to structured audio model:", msg);
    }
  }

  if (signal?.aborted) throw new Error("ABORTED_BY_USER");

  // Try parsing direct SRT output first
  let cues = rawTranscript ? parseSrtContent(rawTranscript) : [];

  // If no valid SRT blocks came back, use gemini-4-hydrogen (with automatic gemini-3.5-flash-lite fallback on 503)
  if (cues.length === 0) {
    const structuredRes = await generateWithModelFallback(
      ["gemini-4-hydrogen", "gemini-3.5-flash-lite"],
      (model) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              audioPart,
              {
                text: `Listen carefully to this audio (duration ${Math.round(
                  durationMs / 1000
                )} seconds). ${langHint} ${
                  rawTranscript ? `Reference transcript: "${rawTranscript}". ` : ""
                }Extract all spoken dialogue segments with accurate startMs and endMs millisecond timestamps. If there is no speech at all, return an empty array.`,
              },
            ],
          },
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  startMs: { type: Type.INTEGER, description: "Start time in milliseconds" },
                  endMs: { type: Type.INTEGER, description: "End time in milliseconds" },
                  text: { type: Type.STRING, description: "Spoken dialogue text" },
                },
                required: ["startMs", "endMs", "text"],
              },
            },
          },
        }),
      signal
    );

    const jsonText = (structuredRes.text ?? "[]").trim();
    const parsed: Array<{ startMs: number; endMs: number; text: string }> = JSON.parse(jsonText);
    cues = parsed
      .filter((item) => item.text && item.text.trim().length > 0)
      .map((item, idx) => {
        const startMs = Math.max(0, Math.min(durationMs - 400, Number(item.startMs) || 0));
        const endMs = Math.max(startMs + 450, Math.min(durationMs, Number(item.endMs) || startMs + 2000));
        return {
          index: idx + 1,
          startMs,
          endMs,
          startTime: formatSrtTime(startMs),
          endTime: formatSrtTime(endMs),
          originalText: item.text.trim(),
          translatedText: "",
        };
      });
  }

  // Clamp and normalize all cues sequentially
  return cues
    .map((c, idx) => {
      const startMs = Math.max(0, Math.min(durationMs - 300, c.startMs));
      const endMs = Math.max(startMs + 400, Math.min(durationMs, c.endMs));
      return {
        ...c,
        index: idx + 1,
        startMs,
        endMs,
        startTime: formatSrtTime(startMs),
        endTime: formatSrtTime(endMs),
      };
    })
    .sort((a, b) => a.startMs - b.startMs)
    .map((c, idx) => ({ ...c, index: idx + 1 }));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function applyPronunciationGlossary(
  text: string,
  glossary?: PronunciationEntry[]
): string {
  if (!text || !glossary || glossary.length === 0) return text;

  const active = glossary
    .filter((entry) => entry.enabled && entry.term.trim().length > 0 && entry.phonetic.trim().length > 0)
    .sort((a, b) => b.term.trim().length - a.term.trim().length);

  if (active.length === 0) return text;

  let result = text;
  for (const entry of active) {
    const rawTerm = entry.term.trim();
    const phonetic = entry.phonetic.trim();
    const escaped = escapeRegExp(rawTerm);
    const startsAsciiWord = /^[A-Za-z0-9_]/.test(rawTerm);
    const endsAsciiWord = /[A-Za-z0-9_]$/.test(rawTerm);
    const prefix = startsAsciiWord ? "(?<![A-Za-z0-9_])" : "";
    const suffix = endsAsciiWord ? "(?![A-Za-z0-9_])" : "";
    const flags = entry.caseSensitive ? "g" : "gi";
    const regex = new RegExp(`${prefix}${escaped}${suffix}`, flags);
    result = result.replace(regex, () => phonetic);
  }

  return result;
}

export async function translateCues(
  cues: SubtitleCue[],
  targetLanguageCode: string,
  targetLanguageName: string,
  signal?: AbortSignal,
  glossary?: PronunciationEntry[]
): Promise<SubtitleCue[]> {
  if (cues.length === 0) return [];
  if (signal?.aborted) throw new Error("ABORTED_BY_USER");

  const ai = getAiClient();

  const payload = cues.map((c) => ({
    index: c.index,
    durationSec: Number(((c.endMs - c.startMs) / 1000).toFixed(2)),
    text: c.originalText,
  }));

  const activeGlossaryTerms = (glossary || [])
    .filter((g) => g.enabled && g.term.trim().length > 0)
    .map((g) => g.term.trim());

  const glossaryRule =
    activeGlossaryTerms.length > 0
      ? `\n4. Preserve these exact brand names/acronyms unchanged in the translated text (do not translate or transliterate them) so our pronunciation glossary can voice them cleanly: ${activeGlossaryTerms.join(", ")}.`
      : "";

  const res = await generateWithModelFallback(
    ["gemini-4-hydrogen", "gemini-3.5-flash-lite"],
    (model) =>
      ai.models.generateContent({
        model,
        contents: `Translate the following subtitle dialogue lines into ${targetLanguageName} (language code: ${targetLanguageCode}).
Important dubbing rules:
1. Keep the meaning accurate and natural for spoken voiceover/dubbing.
2. Match the spoken length closely to each cue's durationSec so the dubbed voice stays synchronized with the video timing.
3. Return every cue index in the exact same order.${glossaryRule}

Cues:
${JSON.stringify(payload, null, 2)}`,
        config: {
          systemInstruction:
            "You are an expert audiovisual dubbing translator. Produce natural, concise spoken translations suitable for voiceover synchronization.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                translatedText: { type: Type.STRING },
              },
              required: ["index", "translatedText"],
            },
          },
        },
      }),
    signal
  );

  if (signal?.aborted) throw new Error("ABORTED_BY_USER");

  const translatedList: Array<{ index: number; translatedText: string }> = JSON.parse(
    (res.text ?? "[]").trim()
  );
  const byIndex = new Map<number, string>();
  for (const item of translatedList) {
    byIndex.set(item.index, (item.translatedText ?? "").trim());
  }

  return cues.map((cue) => ({
    ...cue,
    translatedText: byIndex.get(cue.index) || cue.originalText,
  }));
}

export async function translateCuesBatch(params: {
  cues: SubtitleCue[];
  targetLanguages: Array<{ code: string; nameEn: string }>;
  glossary?: PronunciationEntry[];
  signal?: AbortSignal;
}): Promise<{
  results: Record<string, Array<{ index: number; translatedText: string }>>;
  errors: Record<string, string>;
}> {
  const { cues, targetLanguages, glossary, signal } = params;
  if (cues.length === 0 || targetLanguages.length === 0) {
    return { results: {}, errors: {} };
  }

  const ai = getAiClient();
  const payload = cues.map((c) => ({
    index: c.index,
    durationSec: Number(((c.endMs - c.startMs) / 1000).toFixed(2)),
    text: c.originalText,
  }));

  const activeGlossaryTerms = (glossary || [])
    .filter((g) => g.enabled && g.term.trim().length > 0)
    .map((g) => g.term.trim());

  const glossaryRule =
    activeGlossaryTerms.length > 0
      ? `\n4. Preserve these exact brand names/acronyms unchanged in the translated text (do not translate or transliterate them) so the pronunciation glossary voices them cleanly: ${activeGlossaryTerms.join(", ")}.`
      : "";

  const results: Record<string, Array<{ index: number; translatedText: string }>> = {};
  const errors: Record<string, string> = {};

  const translateSingleLang = async (lang: { code: string; nameEn: string }) => {
    if (signal?.aborted) throw new Error("ABORTED_BY_USER");

    const prompt = `Translate the following subtitle dialogue lines into ${lang.nameEn} (language code: ${lang.code}).
Important dubbing rules:
1. Keep the meaning accurate and natural for spoken voiceover/dubbing.
2. Match the spoken length closely to each cue's durationSec so the dubbed voice stays synchronized with the video timing.
3. Return every cue index in the exact same order.${glossaryRule}

Cues:
${JSON.stringify(payload, null, 2)}`;

    try {
      const interaction = await withGeminiRetry(
        () =>
          ai.interactions.create({
            model: "gemini-4-hydrogen",
            input: prompt,
            system_instruction:
              "You are an expert audiovisual dubbing translator. Produce natural, concise spoken translations suitable for voiceover synchronization.",
            generation_config: { thinking_level: "low" },
            store: false,
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    index: { type: "integer" },
                    translatedText: { type: "string" },
                  },
                  required: ["index", "translatedText"],
                },
              },
            },
          }),
        signal,
        3
      );

      const rawJson = (interaction.output_text ?? "[]")
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const parsed = JSON.parse(rawJson || "[]") as Array<{
        index?: number;
        translatedText?: string;
      }>;

      const byIndex = new Map<number, string>();
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item.index === "number") {
            byIndex.set(item.index, String(item.translatedText ?? "").trim());
          }
        }
      }

      results[lang.code] = cues.map((cue) => ({
        index: cue.index,
        translatedText: byIndex.get(cue.index) || cue.originalText,
      }));
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER")) {
        throw err;
      }
      errors[lang.code] =
        err instanceof Error ? err.message : `Failed to translate into ${lang.nameEn}.`;
    }
  };

  // Run up to 3 target languages concurrently for fast side-by-side comparison without spiking quota
  const concurrency = 3;
  for (let i = 0; i < targetLanguages.length; i += concurrency) {
    const batch = targetLanguages.slice(i, i + concurrency);
    await Promise.all(batch.map((lang) => translateSingleLang(lang)));
  }

  return { results, errors };
}

export async function suggestPronunciationsWithAI(params: {
  term?: string;
  cues?: SubtitleCue[];
  targetLanguageCode: string;
  targetLanguageName: string;
  existingTerms?: string[];
}): Promise<
  Array<{
    term: string;
    phonetic: string;
    category: PronunciationCategory;
    caseSensitive: boolean;
    notes: string;
  }>
> {
  const ai = getAiClient();
  const { term, cues, targetLanguageCode, targetLanguageName, existingTerms = [] } = params;
  const trimmedTerm = term?.trim() || "";

  const validCategories = new Set<PronunciationCategory>(["brand", "acronym", "name", "custom"]);

  let prompt = "";
  if (trimmedTerm) {
    prompt = `Generate the best spoken phonetic spelling for the brand name, acronym, or term "${trimmedTerm}" so that a ${targetLanguageName} (language code: ${targetLanguageCode}) Text-to-Speech voice pronounces it naturally and accurately.

Rules:
- For non-Latin TTS languages (like Khmer, Thai, Japanese, Korean, Chinese), write the phonetic spelling in the target language's native script (e.g. Khmer phonetic transliteration for Khmer voices) so the TTS voice speaks it smoothly without awkward English fallbacks.
- For Latin-script languages (English, French, Spanish, Vietnamese), write a clear, speakable phonetic spelling (e.g. "A P I", "En-vid-ee-uh", "Sass") — do NOT use IPA symbols because standard neural TTS engines read IPA literally.
- Set caseSensitive to true for short all-caps acronyms (2-4 letters like AI, US, IT, OS, API) that could collide with normal words.
- Return an array with exactly 1 item.`;
  } else {
    const sampleLines = (cues || [])
      .slice(0, 80)
      .map((c) => {
        const orig = c.originalText?.trim() || "";
        const trans = c.translatedText?.trim() || "";
        return trans && trans !== orig ? `${orig} | ${trans}` : orig;
      })
      .filter(Boolean)
      .join("\n");

    if (!sampleLines) {
      return [];
    }

    const skipNote =
      existingTerms.length > 0
        ? `Skip terms already in the user's glossary: ${existingTerms.join(", ")}.`
        : "";

    prompt = `Analyze the following video subtitle lines and identify up to 10 brand names, acronyms, technical product names, or proper nouns that a ${targetLanguageName} (language code: ${targetLanguageCode}) Text-to-Speech voice might mispronounce.
${skipNote}

Rules:
- Only include genuinely tricky brand names, acronyms, product names, or foreign proper nouns that appear in the subtitles (exact spelling as written in the subtitles).
- For non-Latin target languages (like Khmer, Thai, Japanese, Korean, Chinese), provide the phonetic spelling in the target language's native script so the TTS engine pronounces it naturally.
- For Latin-script target languages, provide a plain speakable phonetic spelling (never IPA symbols).
- Set caseSensitive to true for short acronyms (e.g. AI, UI, API, SaaS, GPU).
- If no brand names or acronyms need custom pronunciation, return an empty array [].

Subtitles:
${sampleLines}`;
  }

  const interaction = await withGeminiRetry(
    () =>
      ai.interactions.create({
        model: "gemini-4-hydrogen",
        input: prompt,
        system_instruction:
          "You are a localization and neural Text-to-Speech phonetic specialist. Return practical, TTS-ready phonetic spellings without IPA symbols.",
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "array",
            items: {
              type: "object",
              properties: {
                term: { type: "string", description: "Exact brand name, acronym, or proper noun" },
                phonetic: { type: "string", description: "TTS-friendly phonetic spelling in target language" },
                category: {
                  type: "string",
                  enum: ["brand", "acronym", "name", "custom"],
                },
                caseSensitive: { type: "boolean" },
                notes: { type: "string", description: "Short explanation (max 60 chars)" },
              },
              required: ["term", "phonetic", "category", "caseSensitive", "notes"],
            },
          },
        },
      }),
    undefined,
    3
  );

  const rawJson = (interaction.output_text ?? "[]")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(rawJson || "[]") as Array<{
    term?: string;
    phonetic?: string;
    category?: string;
    caseSensitive?: boolean;
    notes?: string;
  }>;

  if (!Array.isArray(parsed)) return [];

  const existingLower = new Set(existingTerms.map((t) => t.trim().toLowerCase()));
  const seen = new Set<string>();
  const cleaned: Array<{
    term: string;
    phonetic: string;
    category: PronunciationCategory;
    caseSensitive: boolean;
    notes: string;
  }> = [];

  for (const item of parsed) {
    const t = (item.term || trimmedTerm || "").trim();
    const p = (item.phonetic || "").trim();
    if (!t || !p) continue;
    const key = t.toLowerCase();
    if (!trimmedTerm && (existingLower.has(key) || seen.has(key))) continue;
    seen.add(key);

    const cat = validCategories.has(item.category as PronunciationCategory)
      ? (item.category as PronunciationCategory)
      : "brand";

    cleaned.push({
      term: t,
      phonetic: p,
      category: cat,
      caseSensitive: Boolean(item.caseSensitive),
      notes: (item.notes || "").trim().slice(0, 120),
    });
  }

  return cleaned;
}

export async function synthesizeGlossaryPreview(
  text: string,
  settings: DubbingSettings
): Promise<{ buffer: Buffer; mimeType: string }> {
  const cleanText = text.trim().slice(0, 180);
  if (!cleanText) {
    throw new Error("Phonetic text is required to preview audio.");
  }

  const previewDir = path.join(JOBS_ROOT, "glossary-previews");
  fs.mkdirSync(previewDir, { recursive: true });
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let outPath = path.join(previewDir, `preview_${stamp}.mp3`);
  let mimeType = "audio/mpeg";

  try {
    if (settings.ttsEngine === "gemini_tts") {
      outPath = path.join(previewDir, `preview_${stamp}.wav`);
      mimeType = "audio/wav";
      try {
        await synthesizeWithGeminiTTS(cleanText, settings.geminiVoiceName, outPath);
      } catch {
        outPath = path.join(previewDir, `preview_${stamp}.mp3`);
        mimeType = "audio/mpeg";
        try {
          await synthesizeWithEdgeTTS(cleanText, settings.voiceId, settings.speechRate || 1.0, outPath);
        } catch {
          await synthesizeWithGoogleFreeTTS(cleanText, settings.targetLanguage || "en", outPath);
        }
      }
    } else {
      try {
        await synthesizeWithEdgeTTS(cleanText, settings.voiceId, settings.speechRate || 1.0, outPath);
      } catch {
        await synthesizeWithGoogleFreeTTS(cleanText, settings.targetLanguage || "en", outPath);
      }
    }

    const buffer = fs.readFileSync(outPath);
    return { buffer, mimeType };
  } finally {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

async function synthesizeWithEdgeTTS(
  text: string,
  voiceId: string,
  speechRate: number,
  outMp3Path: string,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) throw new Error("ABORTED_BY_USER");
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 12000, synthesisTimeoutMs: 25000 });
  await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

  const clampedRate = Math.max(0.6, Math.min(1.8, speechRate));
  const { audioStream } = tts.toStream(text, { rate: clampedRate });

  await new Promise<void>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const onAbort = () => {
      try {
        tts.close();
      } catch {
        // ignore
      }
      reject(new Error("ABORTED_BY_USER"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    audioStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    audioStream.on("error", (err: Error) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      tts.close();
      reject(err);
    });
    audioStream.on("close", () => {
      if (signal) signal.removeEventListener("abort", onAbort);
      tts.close();
      if (signal?.aborted) return reject(new Error("ABORTED_BY_USER"));
      const buf = Buffer.concat(chunks);
      if (buf.length < 100) {
        return reject(new Error("Empty audio returned from neural TTS"));
      }
      fs.writeFileSync(outMp3Path, buf);
      resolve();
    });
  });
}

async function synthesizeWithGoogleFreeTTS(
  text: string,
  langCode: string,
  outMp3Path: string,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) throw new Error("ABORTED_BY_USER");
  const results = await googleTTS.getAllAudioBase64(text, {
    lang: langCode,
    slow: false,
    host: "https://translate.google.com",
    timeout: 15000,
    splitPunct: ",.?!។៕",
  });
  const buffers = results.map((r) => Buffer.from(r.base64, "base64"));
  const combined = Buffer.concat(buffers);
  if (combined.length < 100) {
    throw new Error("Fallback TTS returned empty audio");
  }
  fs.writeFileSync(outMp3Path, combined);
}

async function synthesizeWithGeminiTTS(
  text: string,
  voiceName: "Kore" | "Puck" | "Charon" | "Fenrir" | "Zephyr",
  outWavPath: string,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) throw new Error("ABORTED_BY_USER");
  const ttsAi = getV1BetaAiClient();
  const response = await withGeminiRetry(
    () =>
      ttsAi.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text,
                speechMetadata: {
                  style: "Natural, clear video dubbing voiceover",
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
    signal,
    3
  );

  if (signal?.aborted) throw new Error("ABORTED_BY_USER");
  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error("Gemini TTS did not return audio data");
  }
  fs.writeFileSync(outWavPath, Buffer.from(base64Audio, "base64"));
}

async function probeAudioDurationMs(filePath: string): Promise<number> {
  const { stdout } = await runProcess("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    filePath,
  ]);
  const parsed = JSON.parse(stdout || "{}");
  return Math.max(100, Math.round(Number(parsed.format?.duration ?? 1) * 1000));
}

export async function synthesizeAndAlignCue(
  cue: SubtitleCue,
  nextCueStartMs: number | null,
  settings: DubbingSettings,
  cuesDir: string,
  signal?: AbortSignal,
  registerProc?: (p: ChildProcess) => void
): Promise<{ wavPath: string; actualSpeechMs: number; tempoApplied: number }> {
  const rawText = (cue.translatedText || cue.originalText || "").trim();
  const text = applyPronunciationGlossary(rawText, settings.pronunciationGlossary);
  const rawPathBase = path.join(cuesDir, `cue_${cue.index}_raw`);
  const syncedWavPath = path.join(cuesDir, `cue_${cue.index}.wav`);

  let rawAudioPath = `${rawPathBase}.mp3`;

  if (!text) {
    await runProcess(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "0.3", syncedWavPath],
      signal,
      registerProc
    );
    return { wavPath: syncedWavPath, actualSpeechMs: 300, tempoApplied: 1.0 };
  }

  const effectiveSpeechRate = Math.max(
    0.6,
    Math.min(1.6, Number(cue.speechRate ?? settings.speechRate ?? 1.0))
  );
  const effectiveVoicePitch = Math.max(
    -6,
    Math.min(6, Number(cue.voicePitch ?? settings.voicePitch ?? 0))
  );

  let usedNativeRate = false;

  if (settings.ttsEngine === "gemini_tts") {
    rawAudioPath = `${rawPathBase}.wav`;
    try {
      await synthesizeWithGeminiTTS(text, settings.geminiVoiceName, rawAudioPath, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fallback automatically to zero-key Edge neural TTS if Gemini TTS hits an error
      rawAudioPath = `${rawPathBase}.mp3`;
      try {
        await synthesizeWithEdgeTTS(text, settings.voiceId, effectiveSpeechRate, rawAudioPath, signal);
        usedNativeRate = true;
      } catch {
        await synthesizeWithGoogleFreeTTS(text, settings.targetLanguage, rawAudioPath, signal);
      }
    }
  } else {
    // Zero-API-key Automatic Neural TTS (Edge Neural -> Google Free TTS fallback)
    try {
      await synthesizeWithEdgeTTS(text, settings.voiceId, effectiveSpeechRate, rawAudioPath, signal);
      usedNativeRate = true;
    } catch (err) {
      if (signal?.aborted) throw err;
      await synthesizeWithGoogleFreeTTS(text, settings.targetLanguage, rawAudioPath, signal);
    }
  }

  // Trim dead silence at start/end so timing alignment is razor-sharp
  const trimmedPath = path.join(cuesDir, `cue_${cue.index}_trimmed.wav`);
  await runProcess(
    "ffmpeg",
    [
      "-y",
      "-i",
      rawAudioPath,
      "-af",
      "silenceremove=start_periods=1:start_silence=0.03:start_threshold=-42dB,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-42dB,areverse",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      trimmedPath,
    ],
    signal,
    registerProc
  );

  // Build unified FFmpeg filter chain for pitch shift + speed + timing sync + volume
  const filterChain: string[] = [];

  // Apply pitch shift via sample-rate scaling + duration compensation (works across all TTS engines)
  if (Math.abs(effectiveVoicePitch) >= 0.25) {
    const pitchFactor = Math.pow(2, effectiveVoicePitch / 12);
    const compensateTempo = (1 / pitchFactor).toFixed(4);
    filterChain.push(`asetrate=${Math.round(44100 * pitchFactor)}`, "aresample=44100", `atempo=${compensateTempo}`);
  }

  // Apply base speechRate via FFmpeg atempo if the active engine didn't apply it natively
  if (!usedNativeRate && Math.abs(effectiveSpeechRate - 1.0) >= 0.02) {
    filterChain.push(`atempo=${effectiveSpeechRate.toFixed(3)}`);
  }

  const rawDurationMs = await probeAudioDurationMs(trimmedPath);
  const effectiveRawMs = !usedNativeRate ? Math.round(rawDurationMs / effectiveSpeechRate) : rawDurationMs;
  const cueWindowMs = Math.max(500, cue.endMs - cue.startMs);
  const maxAllowedMs =
    nextCueStartMs !== null ? Math.max(cueWindowMs, nextCueStartMs - cue.startMs - 80) : cueWindowMs + 400;

  let tempo = 1.0;
  if (settings.syncTiming && effectiveRawMs > maxAllowedMs) {
    tempo = Math.min(1.55, Math.max(1.0, Number((effectiveRawMs / maxAllowedMs).toFixed(3))));
  }
  if (tempo > 1.02) {
    filterChain.push(`atempo=${tempo}`);
  }

  if (filterChain.length === 0) {
    filterChain.push("anull");
  }

  await runProcess(
    "ffmpeg",
    [
      "-y",
      "-i",
      trimmedPath,
      "-af",
      filterChain.join(","),
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      syncedWavPath,
    ],
    signal,
    registerProc
  );

  const actualSpeechMs = await probeAudioDurationMs(syncedWavPath);
  return { wavPath: syncedWavPath, actualSpeechMs, tempoApplied: tempo };
}

async function buildVoiceTrackWav(
  cueFiles: Array<{ wavPath: string; startMs: number }>,
  durationMs: number,
  outVoiceWavPath: string,
  signal?: AbortSignal,
  registerProc?: (p: ChildProcess) => void
): Promise<void> {
  const durSec = Math.max(1, durationMs / 1000).toFixed(3);

  if (cueFiles.length === 0) {
    await runProcess(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", durSec, "-c:a", "pcm_s16le", outVoiceWavPath],
      signal,
      registerProc
    );
    return;
  }

  // Mix in batches of 20 inputs so ffmpeg command lines never exceed OS arg limits
  const batchSize = 20;
  const batchOutputs: string[] = [];
  const dir = path.dirname(outVoiceWavPath);

  for (let i = 0; i < cueFiles.length; i += batchSize) {
    const slice = cueFiles.slice(i, i + batchSize);
    const batchOut = path.join(dir, `voice_batch_${Math.floor(i / batchSize)}.wav`);

    const args: string[] = ["-y", "-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo:d=${durSec}`];
    const filterParts: string[] = [];
    const mixInputs: string[] = ["[0:a]"];

    slice.forEach((item, idx) => {
      args.push("-i", item.wavPath);
      const inputIdx = idx + 1;
      const delayMs = Math.max(0, Math.round(item.startMs));
      filterParts.push(`[${inputIdx}:a]adelay=${delayMs}|${delayMs}[d${inputIdx}]`);
      mixInputs.push(`[d${inputIdx}]`);
    });

    filterParts.push(`${mixInputs.join("")}amix=inputs=${slice.length + 1}:duration=first:normalize=0[outa]`);

    await runProcess(
      "ffmpeg",
      [...args, "-filter_complex", filterParts.join(";"), "-map", "[outa]", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", batchOut],
      signal,
      registerProc
    );
    batchOutputs.push(batchOut);
  }

  if (batchOutputs.length === 1) {
    fs.renameSync(batchOutputs[0], outVoiceWavPath);
    return;
  }

  const mergeArgs: string[] = ["-y"];
  batchOutputs.forEach((b) => mergeArgs.push("-i", b));
  const mergeLabels = batchOutputs.map((_, idx) => `[${idx}:a]`).join("");
  await runProcess(
    "ffmpeg",
    [
      ...mergeArgs,
      "-filter_complex",
      `${mergeLabels}amix=inputs=${batchOutputs.length}:duration=first:normalize=0[outa]`,
      "-map",
      "[outa]",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      outVoiceWavPath,
    ],
    signal,
    registerProc
  );
}

function getVoiceEffectFilter(preset?: VoiceEffectPreset): string | null {
  switch (preset) {
    case "podcast_studio":
      return "highpass=f=80,equalizer=f=180:width_type=h:width=160:g=3,equalizer=f=3200:width_type=h:width=1400:g=2.5,acompressor=threshold=-18dB:ratio=3:attack=10:release=120:makeup=2";
    case "radio":
      return "highpass=f=300,lowpass=f=4500,equalizer=f=1800:width_type=h:width=1200:g=4,acompressor=threshold=-20dB:ratio=5:attack=5:release=80:makeup=3";
    case "telephone":
      return "highpass=f=350,lowpass=f=3200,equalizer=f=1400:width_type=h:width=1000:g=5,acompressor=threshold=-22dB:ratio=6:attack=5:release=60:makeup=3";
    case "cinematic_echo":
      return "highpass=f=90,equalizer=f=220:width_type=h:width=180:g=2,aecho=0.8:0.82:55|115:0.32|0.18";
    case "none":
    default:
      return null;
  }
}

export async function mixAndRenderMp4(
  videoPath: string,
  bgStemPath: string,
  cueFiles: Array<{ wavPath: string; startMs: number }>,
  durationMs: number,
  hasOriginalAudio: boolean,
  settings: DubbingSettings,
  outMp4Path: string,
  signal?: AbortSignal,
  registerProc?: (p: ChildProcess) => void
): Promise<void> {
  const workDir = path.dirname(outMp4Path);
  const voiceTrackPath = path.join(workDir, "dub_voice_track.wav");

  await buildVoiceTrackWav(cueFiles, durationMs, voiceTrackPath, signal, registerProc);

  const shouldPreserveBgm = settings.audioMode === "preserve_bgm" && hasOriginalAudio && fs.existsSync(bgStemPath);

  const runMux = async (argsBase: string[]) => {
    try {
      await runProcess(
        "ffmpeg",
        [...argsBase, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", outMp4Path],
        signal,
        registerProc
      );
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER")) {
        throw err;
      }
      // Fallback to H.264 re-encode when source container codec (e.g., VP8/VP9/Theora) cannot be stream-copied into MP4
      await runProcess(
        "ffmpeg",
        [
          ...argsBase,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "21",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-shortest",
          "-movflags",
          "+faststart",
          outMp4Path,
        ],
        signal,
        registerProc
      );
    }
  };

  const effectiveVoiceVol = settings.voiceMuted
    ? 0
    : Math.max(0, Math.min(1.5, Number(settings.voiceVolume ?? 1.08)));
  const effectiveBgmVol = settings.bgmMuted
    ? 0
    : Math.max(0, Math.min(1.5, Number(settings.bgVolume ?? 0.72)));
  const effectiveSfxVol = settings.sfxMuted
    ? 0
    : Math.max(0, Math.min(1.5, Number(settings.sfxVolume ?? 0.85)));
  const duckRatio = Math.max(1.0, Math.min(8.0, Number(settings.duckingRatio ?? 5.0)));

  const voiceFxChain = getVoiceEffectFilter(settings.voiceEffect);
  const voiceProcessingPrefix = voiceFxChain
    ? `${voiceFxChain},volume=${effectiveVoiceVol.toFixed(3)}`
    : `volume=${effectiveVoiceVol.toFixed(3)}`;

  const hasBackgroundContribution =
    shouldPreserveBgm && (effectiveBgmVol > 0.005 || effectiveSfxVol > 0.005);

  if (hasBackgroundContribution) {
    // Split preserved non-dialogue stem into warm musical bed (BGM) and crisp transient/ambient effects (SFX),
    // apply individual gain sliders, apply voice effect DSP preset, then optional sidechain auto-ducking
    const useDucking = duckRatio > 1.1 && effectiveVoiceVol > 0.005;
    const bgFreqFilters = buildFrequencyFilterChain(settings, "bgm_stem");
    const bgFreqSuffix = bgFreqFilters.length > 0 ? `,${bgFreqFilters.join(",")}` : "";
    const filterParts = [
      `[1:a]asplit=2[bgsrc][sfxsrc]`,
      `[bgsrc]lowpass=f=2200,volume=${effectiveBgmVol.toFixed(3)}[bgm]`,
      `[sfxsrc]highpass=f=2200,volume=${effectiveSfxVol.toFixed(3)}[sfx]`,
      `[bgm][sfx]amix=inputs=2:duration=first:normalize=0${bgFreqSuffix}[bgbed]`,
    ];

    if (useDucking) {
      filterParts.push(
        `[2:a]${voiceProcessingPrefix},asplit=2[vsc][vmix]`,
        `[bgbed][vsc]sidechaincompress=threshold=0.015:ratio=${duckRatio.toFixed(2)}:attack=35:release=220[bgduck]`,
        `[bgduck][vmix]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[finala]`
      );
    } else {
      filterParts.push(
        `[2:a]${voiceProcessingPrefix}[vmix]`,
        `[bgbed][vmix]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[finala]`
      );
    }

    await runMux([
      "-y",
      "-i",
      videoPath,
      "-i",
      bgStemPath,
      "-i",
      voiceTrackPath,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "0:v:0",
      "-map",
      "[finala]",
    ]);
  } else {
    // Mute original audio completely (or both BGM/SFX muted) and mux processed voiceover into MP4
    const voiceFilter =
      effectiveVoiceVol > 0.005
        ? `[1:a]${voiceProcessingPrefix},loudnorm=I=-16:TP=-1.5:LRA=11[finala]`
        : `[1:a]volume=0[finala]`;

    await runMux([
      "-y",
      "-i",
      videoPath,
      "-i",
      voiceTrackPath,
      "-filter_complex",
      voiceFilter,
      "-map",
      "0:v:0",
      "-map",
      "[finala]",
    ]);
  }
}
