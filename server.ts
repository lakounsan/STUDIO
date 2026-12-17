import "dotenv/config";
import express, { type Request, type Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import type { ChildProcess } from "child_process";
import { createServer as createViteServer } from "vite";
import type {
  DubbingSettings,
  DubJobSnapshot,
  SubtitleCue,
  VideoMetadata,
} from "./src/types/dubbing.ts";
import { TARGET_LANGUAGES } from "./src/types/dubbing.ts";
import v2Router from "./server/v2/index.ts";
import {
  buildSrtString,
  ensureVideoDir,
  extractAudioTrack,
  extractBackgroundStem,
  getVideoDir,
  mixAndRenderMp4,
  probeVideo,
  suggestPronunciationsWithAI,
  synthesizeAndAlignCue,
  synthesizeGlossaryPreview,
  transcribeAudioToCues,
  translateCues,
  translateCuesBatch,
} from "./server/dubEngine.ts";

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use("/api/v2", v2Router);

const UPLOAD_TMP = path.join(process.env.DUB_STORAGE_DIR || (process.env.NODE_ENV === "production" ? "/tmp/dubber-studios" : "./data/dubber-studios"), "uploads");
fs.mkdirSync(UPLOAD_TMP, { recursive: true });

const upload = multer({
  dest: UPLOAD_TMP,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB video support
});

interface VideoRecord {
  meta: VideoMetadata;
  inputPath: string;
}

interface ActiveJob {
  snapshot: DubJobSnapshot;
  controller: AbortController;
  activeProcs: Set<ChildProcess>;
  listeners: Set<Response>;
}

const videos = new Map<string, VideoRecord>();
const jobs = new Map<string, ActiveJob>();

function broadcastJob(job: ActiveJob) {
  const payload = `data: ${JSON.stringify(job.snapshot)}\n\n`;
  for (const res of job.listeners) {
    try {
      res.write(payload);
    } catch {
      job.listeners.delete(res);
    }
  }
}

function updateJob(job: ActiveJob, patch: Partial<DubJobSnapshot>) {
  job.snapshot = { ...job.snapshot, ...patch };
  broadcastJob(job);
}

function registerProc(job: ActiveJob, proc: ChildProcess) {
  job.activeProcs.add(proc);
  proc.on("close", () => job.activeProcs.delete(proc));
  proc.on("error", () => job.activeProcs.delete(proc));
}

// 1. Upload & Analyze Video (single request for small files)
app.post("/api/dub/upload", upload.single("video"), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No video file provided." });
    }

    const videoId = `vid_${crypto.randomBytes(6).toString("hex")}`;
    const videoDir = ensureVideoDir(videoId);
    const inputPath = path.join(videoDir, "input.mp4");
    fs.renameSync(req.file.path, inputPath);

    const meta = await probeVideo(inputPath, videoId, req.file.originalname, req.file.size);
    videos.set(videoId, { meta, inputPath });

    return res.json(meta);
  } catch (err) {
    console.error("Upload error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to inspect uploaded video.",
    });
  }
});

// 1B. Chunked Upload for large video files (avoids Cloud Run / reverse-proxy single-request size limits)
const pendingChunkUploads = new Map<
  string,
  { inputPath: string; filename: string; expectedSize: number; receivedBytes: number }
>();

app.post("/api/dub/upload/init", (req: Request, res: Response) => {
  try {
    const { filename, fileSize } = req.body as { filename?: string; fileSize?: number };
    const safeName = typeof filename === "string" && filename.trim() ? filename.trim() : "video.mp4";
    const size = Number(fileSize) || 0;
    if (size > 500 * 1024 * 1024) {
      return res.status(413).json({ error: "Video file exceeds the 500 MB maximum limit." });
    }

    const videoId = `vid_${crypto.randomBytes(6).toString("hex")}`;
    const videoDir = ensureVideoDir(videoId);
    const inputPath = path.join(videoDir, "input.mp4");
    fs.writeFileSync(inputPath, Buffer.alloc(0));

    pendingChunkUploads.set(videoId, {
      inputPath,
      filename: safeName,
      expectedSize: size,
      receivedBytes: 0,
    });

    return res.json({ videoId });
  } catch (err) {
    console.error("Chunked upload init error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to initialize video upload.",
    });
  }
});

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
});

app.post(
  "/api/dub/upload/chunk/:videoId",
  (req: Request, res: Response, next: express.NextFunction) => {
    const ct = req.headers["content-type"] || "";
    if (ct.includes("multipart/form-data")) {
      return chunkUpload.single("chunk")(req, res, next);
    }
    return express.raw({ type: "*/*", limit: "12mb" })(req, res, next);
  },
  (req: Request, res: Response) => {
    try {
      const { videoId } = req.params;
      const pending = pendingChunkUploads.get(videoId);
      if (!pending) {
        return res
          .status(404)
          .json({ error: "Upload session not found or expired. Please try importing again." });
      }
      const buf: Buffer | undefined = req.file?.buffer || (Buffer.isBuffer(req.body) ? req.body : undefined);
      if (!buf || buf.length === 0) {
        return res.status(400).json({ error: "Empty video chunk received." });
      }
      if (pending.receivedBytes + buf.length > 500 * 1024 * 1024) {
        return res.status(413).json({ error: "Video file exceeds the 500 MB maximum limit." });
      }

      fs.appendFileSync(pending.inputPath, buf);
      pending.receivedBytes += buf.length;
      return res.json({ ok: true, receivedBytes: pending.receivedBytes });
    } catch (err) {
      console.error("Chunk upload error:", err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to write video chunk.",
      });
    }
  }
);

app.post("/api/dub/upload/complete/:videoId", async (req: Request, res: Response) => {
  try {
    const { videoId } = req.params;
    const pending = pendingChunkUploads.get(videoId);
    if (!pending) {
      return res.status(404).json({ error: "Upload session not found. Please import the video again." });
    }
    pendingChunkUploads.delete(videoId);

    const stat = fs.statSync(pending.inputPath);
    if (stat.size === 0) {
      return res.status(400).json({ error: "Uploaded video file is empty." });
    }

    const meta = await probeVideo(pending.inputPath, videoId, pending.filename, stat.size);
    videos.set(videoId, { meta, inputPath: pending.inputPath });
    return res.json(meta);
  } catch (err) {
    console.error("Chunked upload complete error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to analyze uploaded video.",
    });
  }
});

// 2. Start Full 4-Stage AI Dubbing Pipeline
app.post("/api/dub/start", async (req: Request, res: Response) => {
  const { videoId, settings } = req.body as { videoId: string; settings: DubbingSettings };
  const record = videos.get(videoId);
  if (!record) {
    return res.status(404).json({ error: "Imported video not found. Please upload the video again." });
  }

  const jobId = `job_${crypto.randomBytes(6).toString("hex")}`;
  const controller = new AbortController();

  const activeJob: ActiveJob = {
    controller,
    activeProcs: new Set(),
    listeners: new Set(),
    snapshot: {
      jobId,
      videoId,
      stage: "extract_srt",
      progress: 4,
      message: "Extracting audio stream and separating background music...",
      messageKm: "កំពុងបំបែកសំឡេងពីវីដេអូ និងរក្សាទុកភ្លេង Background...",
      cues: [],
      originalSrt: "",
      translatedSrt: "",
    },
  };

  jobs.set(jobId, activeJob);
  res.json({ jobId, snapshot: activeJob.snapshot });

  // Run pipeline asynchronously in background
  runFullPipeline(activeJob, record, settings).catch((err) => {
    console.error("Pipeline fatal error:", err);
  });
});

async function runFullPipeline(job: ActiveJob, record: VideoRecord, settings: DubbingSettings) {
  const { signal } = job.controller;
  const videoDir = getVideoDir(record.meta.videoId);
  const cuesDir = path.join(videoDir, "cues");
  const mp3Path = path.join(videoDir, "extracted_audio.mp3");
  const bgStemPath = path.join(videoDir, "bg_stem.wav");
  const finalMp4Path = path.join(videoDir, "dubbed_final.mp4");

  const trackProc = (p: ChildProcess) => registerProc(job, p);

  try {
    if (!record.meta.hasAudio) {
      throw new Error("The imported video does not contain an audio track to transcribe.");
    }

    // Stage 1A: Extract Audio & Preserve Background Music/SFX Stem in parallel
    updateJob(job, {
      stage: "extract_srt",
      progress: 10,
      message: "Extracting dialogue track and preserving background music/SFX...",
      messageKm: "កំពុងទាញយកសំឡេងនិយាយ និងបំបែកភ្លេង/សំឡេង Background...",
    });

    await Promise.all([
      extractAudioTrack(record.inputPath, mp3Path, signal, trackProc, settings),
      settings.audioMode === "preserve_bgm"
        ? extractBackgroundStem(
            record.inputPath,
            bgStemPath,
            record.meta.hasAudio,
            record.meta.channels,
            record.meta.durationMs,
            signal,
            trackProc
          )
        : Promise.resolve(),
    ]);

    if (signal.aborted) throw new Error("ABORTED_BY_USER");

    // Stage 1B: Transcribe to SRT
    updateJob(job, {
      stage: "extract_srt",
      progress: 24,
      message: "Transcribing spoken dialogue into SRT timestamps...",
      messageKm: "កំពុងបំប្លែងសំឡេងនិយាយទៅជាអត្ថបទ SRT...",
    });

    let cues = await transcribeAudioToCues(
      mp3Path,
      record.meta.durationMs,
      settings.sourceLanguage,
      signal
    );

    if (cues.length === 0) {
      throw new Error("No spoken dialogue was detected in the imported video.");
    }

    const originalSrt = buildSrtString(cues, "originalText");
    updateJob(job, {
      stage: "translate_srt",
      progress: 38,
      cues,
      originalSrt,
      message: `Extracted ${cues.length} subtitle cues. Translating into target language...`,
      messageKm: `ទាញយកបាន ${cues.length} ឃ្លា។ កំពុងបកប្រែទៅភាសាដែលបានកំណត់...`,
    });

    // Stage 2: Translate SRT
    const targetLangObj = TARGET_LANGUAGES.find((l) => l.code === settings.targetLanguage);
    const targetLangName = targetLangObj?.nameEn || settings.targetLanguage;

    cues = await translateCues(
      cues,
      settings.targetLanguage,
      targetLangName,
      signal,
      settings.pronunciationGlossary
    );
    const translatedSrt = buildSrtString(cues, "translatedText");

    updateJob(job, {
      stage: "synthesize_tts",
      progress: 52,
      cues,
      translatedSrt,
      message: "Generating automatic timing-synced voiceover (no API key required)...",
      messageKm: "កំពុងបង្កើតសំឡេងថ្មីដោយស្វ័យប្រវត្តិ និងតម្រឹម Timing...",
    });

    // Stage 3: Synthesize TTS & Align Timing per cue
    const cueAudioRefs: Array<{ wavPath: string; startMs: number }> = [];
    for (let i = 0; i < cues.length; i++) {
      if (signal.aborted) throw new Error("ABORTED_BY_USER");
      const cue = cues[i];
      const nextStart = i + 1 < cues.length ? cues[i + 1].startMs : null;

      const synth = await synthesizeAndAlignCue(cue, nextStart, settings, cuesDir, signal, trackProc);
      cueAudioRefs.push({ wavPath: synth.wavPath, startMs: cue.startMs });

      cues[i] = {
        ...cue,
        actualSpeechMs: synth.actualSpeechMs,
        tempoApplied: synth.tempoApplied,
        audioReady: true,
      };

      const pct = 52 + Math.round(((i + 1) / cues.length) * 30);
      updateJob(job, {
        stage: "synthesize_tts",
        progress: pct,
        cues: [...cues],
        message: `Synthesized voice cue ${i + 1} of ${cues.length}...`,
        messageKm: `បង្កើតសំឡេងទី ${i + 1} ក្នុងចំណោម ${cues.length}...`,
      });
    }

    if (signal.aborted) throw new Error("ABORTED_BY_USER");

    // Stage 4: Mix Background Stem + Dubbed Voice & Export Final MP4
    updateJob(job, {
      stage: "mix_export",
      progress: 88,
      message:
        settings.audioMode === "preserve_bgm"
          ? "Merging dubbed voice with preserved background music & SFX into MP4..."
          : "Muting original audio and rendering final dubbed MP4...",
      messageKm:
        settings.audioMode === "preserve_bgm"
          ? "កំពុងផ្តុំសំឡេងថ្មីជាមួយភ្លេង Background និងបង្កើតឯកសារ MP4..."
          : "កំពុងបិទសំឡេងដើម និងផ្តុំសំឡេងថ្មីទៅក្នុងវីដេអូ MP4...",
    });

    await mixAndRenderMp4(
      record.inputPath,
      bgStemPath,
      cueAudioRefs,
      record.meta.durationMs,
      record.meta.hasAudio,
      settings,
      finalMp4Path,
      signal,
      trackProc
    );

    if (signal.aborted) throw new Error("ABORTED_BY_USER");

    const ts = Date.now();
    updateJob(job, {
      stage: "completed",
      progress: 100,
      cues: [...cues],
      originalSrt,
      translatedSrt,
      dubbedVideoUrl: `/api/dub/media/${record.meta.videoId}/dubbed_final.mp4?t=${ts}`,
      backgroundAudioUrl:
        settings.audioMode === "preserve_bgm" && fs.existsSync(bgStemPath)
          ? `/api/dub/media/${record.meta.videoId}/bg_stem.wav?t=${ts}`
          : undefined,
      message: "Dubbing complete. Your MP4 and SRT files are ready to preview and download.",
      messageKm: "រួចរាល់! វីដេអូ MP4 ថ្មី និងឯកសារ SRT អាចចាក់មើល និងទាញយកបានហើយ។",
    });
  } catch (err) {
    const isAborted =
      signal.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER");
    if (isAborted) {
      updateJob(job, {
        stage: "stopped",
        message: "Dubbing stopped by user.",
        messageKm: "ដំណើរការត្រូវបានបញ្ឈប់ដោយអ្នកប្រើប្រាស់។",
      });
    } else {
      const rawMsg = err instanceof Error ? err.message : "Dubbing pipeline failed.";
      const isBusy = rawMsg.includes("503") || rawMsg.includes("UNAVAILABLE") || rawMsg.includes("high demand");
      const errMsg = isBusy
        ? "AI transcription/translation service is experiencing temporary high demand (503). Please click Start again in a few seconds."
        : rawMsg;
      const errMsgKm = isBusy
        ? "ប្រព័ន្ធ AI កំពុងមានអ្នកប្រើប្រាស់ច្រើនបណ្តោះអាសន្ន (503)។ សូមចុច «ចាប់ផ្តើម» ម្តងទៀតក្នុងរយៈពេលប៉ុន្មានវិនាទី។"
        : `មានបញ្ហា: ${rawMsg}`;
      updateJob(job, {
        stage: "error",
        error: errMsg,
        message: errMsg,
        messageKm: errMsgKm,
      });
    }
  }
}

// 3. Re-synthesize & Re-mix after editing SRT cues or audio mix settings
app.post("/api/dub/remix", async (req: Request, res: Response) => {
  const { videoId, cues, settings } = req.body as {
    videoId: string;
    cues: SubtitleCue[];
    settings: DubbingSettings;
  };
  const record = videos.get(videoId);
  if (!record) {
    return res.status(404).json({ error: "Video not found." });
  }

  const jobId = `job_${crypto.randomBytes(6).toString("hex")}`;
  const controller = new AbortController();

  const activeJob: ActiveJob = {
    controller,
    activeProcs: new Set(),
    listeners: new Set(),
    snapshot: {
      jobId,
      videoId,
      stage: "synthesize_tts",
      progress: 45,
      message: "Re-synthesizing edited subtitles and updating MP4...",
      messageKm: "កំពុងបង្កើតសំឡេងឡើងវិញតាមអត្ថបទដែលបានកែ និងផ្តុំ MP4...",
      cues,
      originalSrt: buildSrtString(cues, "originalText"),
      translatedSrt: buildSrtString(cues, "translatedText"),
    },
  };

  jobs.set(jobId, activeJob);
  res.json({ jobId, snapshot: activeJob.snapshot });

  (async () => {
    const { signal } = controller;
    const videoDir = getVideoDir(videoId);
    const cuesDir = path.join(videoDir, "cues");
    const bgStemPath = path.join(videoDir, "bg_stem.wav");
    const finalMp4Path = path.join(videoDir, "dubbed_final.mp4");
    const trackProc = (p: ChildProcess) => registerProc(activeJob, p);

    try {
      if (settings.audioMode === "preserve_bgm" && !fs.existsSync(bgStemPath)) {
        await extractBackgroundStem(
          record.inputPath,
          bgStemPath,
          record.meta.hasAudio,
          record.meta.channels,
          record.meta.durationMs,
          signal,
          trackProc
        );
      }

      const updatedCues = [...cues];
      const cueRefs: Array<{ wavPath: string; startMs: number }> = [];

      for (let i = 0; i < updatedCues.length; i++) {
        if (signal.aborted) throw new Error("ABORTED_BY_USER");
        const cue = updatedCues[i];
        const nextStart = i + 1 < updatedCues.length ? updatedCues[i + 1].startMs : null;
        const synth = await synthesizeAndAlignCue(cue, nextStart, settings, cuesDir, signal, trackProc);
        cueRefs.push({ wavPath: synth.wavPath, startMs: cue.startMs });
        updatedCues[i] = {
          ...cue,
          actualSpeechMs: synth.actualSpeechMs,
          tempoApplied: synth.tempoApplied,
          audioReady: true,
        };

        const pct = 45 + Math.round(((i + 1) / updatedCues.length) * 40);
        updateJob(activeJob, {
          progress: pct,
          cues: [...updatedCues],
          message: `Re-synthesized cue ${i + 1} of ${updatedCues.length}...`,
          messageKm: `បង្កើតសំឡេងឡើងវិញ ${i + 1}/${updatedCues.length}...`,
        });
      }

      updateJob(activeJob, {
        stage: "mix_export",
        progress: 90,
        message: "Rendering updated MP4...",
        messageKm: "កំពុងផលិតវីដេអូ MP4 ថ្មី...",
      });

      await mixAndRenderMp4(
        record.inputPath,
        bgStemPath,
        cueRefs,
        record.meta.durationMs,
        record.meta.hasAudio,
        settings,
        finalMp4Path,
        signal,
        trackProc
      );

      const ts = Date.now();
      updateJob(activeJob, {
        stage: "completed",
        progress: 100,
        cues: [...updatedCues],
        translatedSrt: buildSrtString(updatedCues, "translatedText"),
        dubbedVideoUrl: `/api/dub/media/${videoId}/dubbed_final.mp4?t=${ts}`,
        backgroundAudioUrl:
          settings.audioMode === "preserve_bgm" && fs.existsSync(bgStemPath)
            ? `/api/dub/media/${videoId}/bg_stem.wav?t=${ts}`
            : undefined,
        message: "Updated MP4 rendered successfully.",
        messageKm: "បានកែសម្រួល និងផលិត MP4 ថ្មីដោយជោគជ័យ!",
      });
    } catch (err) {
      const isAborted =
        signal.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER");
      if (isAborted) {
        updateJob(activeJob, {
          stage: "stopped",
          message: "Re-mix stopped by user.",
          messageKm: "ត្រូវបានបញ្ឈប់ដោយអ្នកប្រើប្រាស់។",
        });
      } else {
        const msg = err instanceof Error ? err.message : "Re-mix failed.";
        updateJob(activeJob, { stage: "error", error: msg, message: msg, messageKm: `មានបញ្ហា: ${msg}` });
      }
    }
  })();
});

// 3B. Fast Audio-Only Re-Mix (reuses synthesized cue WAVs when adjusting BGM / SFX / Voiceover gains)
app.post("/api/dub/remix-audio", async (req: Request, res: Response) => {
  const { videoId, cues, settings } = req.body as {
    videoId: string;
    cues: SubtitleCue[];
    settings: DubbingSettings;
  };
  const record = videos.get(videoId);
  if (!record) {
    return res.status(404).json({ error: "Video not found." });
  }

  const jobId = `job_${crypto.randomBytes(6).toString("hex")}`;
  const controller = new AbortController();

  const activeJob: ActiveJob = {
    controller,
    activeProcs: new Set(),
    listeners: new Set(),
    snapshot: {
      jobId,
      videoId,
      stage: "mix_export",
      progress: 65,
      message: "Applying new audio mix levels (BGM, SFX, Voiceover) to MP4...",
      messageKm: "កំពុងលាយកម្រិតសំឡេងថ្មី (BGM, SFX, Voiceover) ទៅក្នុងវីដេអូ MP4...",
      cues,
      originalSrt: buildSrtString(cues, "originalText"),
      translatedSrt: buildSrtString(cues, "translatedText"),
    },
  };

  jobs.set(jobId, activeJob);
  res.json({ jobId, snapshot: activeJob.snapshot });

  (async () => {
    const { signal } = controller;
    const videoDir = getVideoDir(videoId);
    const cuesDir = path.join(videoDir, "cues");
    const bgStemPath = path.join(videoDir, "bg_stem.wav");
    const finalMp4Path = path.join(videoDir, "dubbed_final.mp4");
    const trackProc = (p: ChildProcess) => registerProc(activeJob, p);

    try {
      if (settings.audioMode === "preserve_bgm" && !fs.existsSync(bgStemPath)) {
        updateJob(activeJob, {
          progress: 72,
          message: "Extracting preserved background music & SFX stem...",
          messageKm: "កំពុងទាញយកស្រទាប់ភ្លេង Background និង SFX...",
        });
        await extractBackgroundStem(
          record.inputPath,
          bgStemPath,
          record.meta.hasAudio,
          record.meta.channels,
          record.meta.durationMs,
          signal,
          trackProc
        );
      }

      const cueRefs: Array<{ wavPath: string; startMs: number }> = [];
      for (let i = 0; i < cues.length; i++) {
        const cue = cues[i];
        const wavPath = path.join(cuesDir, `cue_${cue.index}.wav`);
        if (fs.existsSync(wavPath)) {
          cueRefs.push({ wavPath, startMs: cue.startMs });
        } else {
          const nextStart = i + 1 < cues.length ? cues[i + 1].startMs : null;
          const synth = await synthesizeAndAlignCue(cue, nextStart, settings, cuesDir, signal, trackProc);
          cueRefs.push({ wavPath: synth.wavPath, startMs: cue.startMs });
        }
      }

      updateJob(activeJob, {
        progress: 86,
        message: "Mixing BGM, SFX, and Voiceover tracks into MP4...",
        messageKm: "កំពុងផ្តុំស្រទាប់ភ្លេង BGM, SFX និងសំឡេងថ្មីជា MP4...",
      });

      await mixAndRenderMp4(
        record.inputPath,
        bgStemPath,
        cueRefs,
        record.meta.durationMs,
        record.meta.hasAudio,
        settings,
        finalMp4Path,
        signal,
        trackProc
      );

      const ts = Date.now();
      updateJob(activeJob, {
        stage: "completed",
        progress: 100,
        cues: [...cues],
        dubbedVideoUrl: `/api/dub/media/${videoId}/dubbed_final.mp4?t=${ts}`,
        backgroundAudioUrl:
          settings.audioMode === "preserve_bgm" && fs.existsSync(bgStemPath)
            ? `/api/dub/media/${videoId}/bg_stem.wav?t=${ts}`
            : undefined,
        message: "Audio mix updated and rendered to MP4.",
        messageKm: "បានកែសម្រួលការលាយសំឡេង និងផលិត MP4 ថ្មីរួចរាល់!",
      });
    } catch (err) {
      const isAborted =
        signal.aborted || (err instanceof Error && err.message === "ABORTED_BY_USER");
      if (isAborted) {
        updateJob(activeJob, {
          stage: "stopped",
          message: "Audio mix stopped by user.",
          messageKm: "ត្រូវបានបញ្ឈប់ដោយអ្នកប្រើប្រាស់។",
        });
      } else {
        const msg = err instanceof Error ? err.message : "Audio mix failed.";
        updateJob(activeJob, { stage: "error", error: msg, message: msg, messageKm: `មានបញ្ហា: ${msg}` });
      }
    }
  })();
});

// 4. Stop Active Job Immediately
app.post("/api/dub/stop/:jobId", (req: Request, res: Response) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }
  job.controller.abort();
  for (const proc of job.activeProcs) {
    try {
      proc.kill("SIGKILL");
    } catch {
      // ignore
    }
  }
  updateJob(job, {
    stage: "stopped",
    message: "Dubbing stopped by user.",
    messageKm: "ដំណើរការត្រូវបានបញ្ឈប់ដោយអ្នកប្រើប្រាស់។",
  });
  return res.json({ stopped: true, snapshot: job.snapshot });
});

// 5. SSE Stream & Status Polling
app.get("/api/dub/events/:jobId", (req: Request, res: Response) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).end();
  }
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  job.listeners.add(res);
  res.write(`data: ${JSON.stringify(job.snapshot)}\n\n`);

  req.on("close", () => {
    job.listeners.delete(res);
  });
});

app.get("/api/dub/status/:jobId", (req: Request, res: Response) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }
  return res.json(job.snapshot);
});

// 6. Media Streaming with Range Support (Video / Background Audio / Cue Audio)
app.get("/api/dub/media/:videoId/:file", (req: Request, res: Response) => {
  const { videoId, file } = req.params;
  const allowed = new Set(["input.mp4", "dubbed_final.mp4", "bg_stem.wav"]);
  if (!allowed.has(file)) {
    return res.status(403).send("Forbidden");
  }
  const filePath = path.join(getVideoDir(videoId), file);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send("Not found");
  }

  const stat = fs.statSync(filePath);
  const contentType = file.endsWith(".wav") ? "audio/wav" : "video/mp4";
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunkSize = end - start + 1;

    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": contentType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": stat.size,
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
    });
    fs.createReadStream(filePath).pipe(res);
  }
});

app.get("/api/dub/cue-audio/:videoId/:index", (req: Request, res: Response) => {
  const idx = Number(req.params.index);
  if (!Number.isFinite(idx) || idx < 1) {
    return res.status(400).send("Invalid index");
  }
  const wavPath = path.join(getVideoDir(req.params.videoId), "cues", `cue_${idx}.wav`);
  if (!fs.existsSync(wavPath)) {
    return res.status(404).send("Cue audio not found");
  }
  res.setHeader("Content-Type", "audio/wav");
  fs.createReadStream(wavPath).pipe(res);
});

// 7. Downloads (MP4, Original SRT, Translated SRT, Background Audio)
app.get("/api/dub/download/:jobId/:type", (req: Request, res: Response) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }
  const videoId = job.snapshot.videoId;
  const videoDir = getVideoDir(videoId);
  const { type } = req.params;

  if (type === "mp4") {
    const mp4Path = path.join(videoDir, "dubbed_final.mp4");
    if (!fs.existsSync(mp4Path)) return res.status(404).send("MP4 not ready yet");
    return res.download(mp4Path, `dubbed_${videoId}.mp4`);
  }
  if (type === "original-srt") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="original_${videoId}.srt"`);
    return res.send(job.snapshot.originalSrt || "");
  }
  if (type === "translated-srt") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="translated_${videoId}.srt"`);
    return res.send(job.snapshot.translatedSrt || "");
  }
  if (type === "background-wav") {
    const wavPath = path.join(videoDir, "bg_stem.wav");
    if (!fs.existsSync(wavPath)) return res.status(404).send("Background audio stem not found");
    return res.download(wavPath, `background_music_sfx_${videoId}.wav`);
  }
  return res.status(400).send("Unsupported download type");
});

// 8. AI Pronunciation Glossary Suggestions (single term or full subtitle scan)
app.post("/api/dub/glossary/suggest", async (req: Request, res: Response) => {
  try {
    const { term, cues, targetLanguage, existingTerms } = req.body as {
      term?: string;
      cues?: SubtitleCue[];
      targetLanguage?: string;
      existingTerms?: string[];
    };

    const langCode = typeof targetLanguage === "string" && targetLanguage.trim() ? targetLanguage.trim() : "en";
    const langObj = TARGET_LANGUAGES.find((l) => l.code === langCode);
    const targetLanguageName = langObj?.nameEn || langCode;

    const hasTerm = typeof term === "string" && term.trim().length > 0;
    const hasCues = Array.isArray(cues) && cues.length > 0;
    if (!hasTerm && !hasCues) {
      return res.status(400).json({ error: "Provide a brand/acronym term or subtitle cues to scan." });
    }

    const suggestions = await suggestPronunciationsWithAI({
      term: hasTerm ? term.trim().slice(0, 120) : undefined,
      cues: hasCues ? cues : undefined,
      targetLanguageCode: langCode,
      targetLanguageName,
      existingTerms: Array.isArray(existingTerms) ? existingTerms.filter((t) => typeof t === "string") : [],
    });

    return res.json({ suggestions });
  } catch (err) {
    console.error("Glossary AI suggest error:", err);
    const msg = err instanceof Error ? err.message : "Failed to generate AI pronunciation suggestions.";
    return res.status(500).json({ error: msg });
  }
});

// 9. Audition / Preview Custom Phonetic Pronunciation using active TTS Voice
app.post("/api/dub/glossary/preview", async (req: Request, res: Response) => {
  try {
    const { text, settings } = req.body as { text?: string; settings?: DubbingSettings };
    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ error: "Phonetic text is required." });
    }
    if (!settings) {
      return res.status(400).json({ error: "Voice settings are required." });
    }

    const { buffer, mimeType } = await synthesizeGlossaryPreview(text.trim(), settings);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "no-store");
    return res.send(buffer);
  } catch (err) {
    console.error("Glossary preview TTS error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to synthesize pronunciation preview.",
    });
  }
});

// 10. Re-synthesize & Audition a Single Subtitle Cue with Per-Cue Pitch / Rate
app.post("/api/dub/cue-preview", async (req: Request, res: Response) => {
  try {
    const { videoId, cue, nextCueStartMs, settings } = req.body as {
      videoId?: string;
      cue?: SubtitleCue;
      nextCueStartMs?: number | null;
      settings?: DubbingSettings;
    };

    if (!videoId || !cue || !settings) {
      return res.status(400).json({ error: "videoId, cue, and settings are required." });
    }

    const cuesDir = path.join(ensureVideoDir(videoId), "cues");
    const synth = await synthesizeAndAlignCue(
      cue,
      typeof nextCueStartMs === "number" ? nextCueStartMs : null,
      settings,
      cuesDir
    );

    return res.json({
      audioUrl: `/api/dub/cue-audio/${videoId}/${cue.index}?t=${Date.now()}`,
      actualSpeechMs: synth.actualSpeechMs,
      tempoApplied: synth.tempoApplied,
    });
  } catch (err) {
    console.error("Single cue preview error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to preview subtitle cue.",
    });
  }
});

// 11. Pre-Render SRT Extraction (transcribe cues without running TTS or MP4 render)
app.post("/api/dub/extract-srt", async (req: Request, res: Response) => {
  try {
    const { videoId, settings } = req.body as {
      videoId?: string;
      settings?: DubbingSettings;
    };

    if (!videoId) {
      return res.status(400).json({ error: "videoId is required." });
    }
    const record = videos.get(videoId);
    if (!record) {
      return res.status(404).json({ error: "Imported video not found. Please upload the video again." });
    }
    if (!record.meta.hasAudio) {
      return res.status(400).json({ error: "The imported video does not contain an audio track to transcribe." });
    }

    const videoDir = ensureVideoDir(videoId);
    const mp3Path = path.join(videoDir, "extracted_audio.mp3");

    await extractAudioTrack(record.inputPath, mp3Path, undefined, undefined, settings);
    const cues = await transcribeAudioToCues(
      mp3Path,
      record.meta.durationMs,
      settings?.sourceLanguage || "auto"
    );

    if (cues.length === 0) {
      return res.status(400).json({ error: "No spoken dialogue was detected in the imported video." });
    }

    const originalSrt = buildSrtString(cues, "originalText");
    return res.json({ cues, originalSrt });
  } catch (err) {
    console.error("Pre-render SRT extract error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to extract SRT subtitles from video.",
    });
  }
});

// 12. Batch Multi-Language Translation Preview (side-by-side comparison before rendering)
app.post("/api/dub/batch-translate", async (req: Request, res: Response) => {
  try {
    const { cues, targetLanguages, glossary } = req.body as {
      cues?: SubtitleCue[];
      targetLanguages?: string[];
      glossary?: DubbingSettings["pronunciationGlossary"];
    };

    if (!Array.isArray(cues) || cues.length === 0) {
      return res.status(400).json({ error: "Subtitle cues are required for batch translation." });
    }
    if (!Array.isArray(targetLanguages) || targetLanguages.length === 0) {
      return res.status(400).json({ error: "Select at least one target language to preview." });
    }

    const uniqueCodes = Array.from(
      new Set(targetLanguages.filter((c): c is string => typeof c === "string" && c.trim().length > 0))
    ).slice(0, 6);

    const resolvedLangs = uniqueCodes.map((code) => {
      const found = TARGET_LANGUAGES.find((l) => l.code === code);
      return {
        code,
        nameEn: found?.nameEn || code,
      };
    });

    const batch = await translateCuesBatch({
      cues,
      targetLanguages: resolvedLangs,
      glossary,
    });

    if (Object.keys(batch.results).length === 0 && Object.keys(batch.errors).length > 0) {
      const firstErr = Object.values(batch.errors)[0];
      return res.status(502).json({ error: firstErr || "Batch translation failed." });
    }

    return res.json(batch);
  } catch (err) {
    console.error("Batch translate error:", err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to translate cues across target languages.",
    });
  }
});

// Platform health check (Render healthCheckPath).
app.get("/api/health", (_req: Request, res: Response) => {
  return res.status(200).json({ status: "ok", service: "dubber-studios-api", timestamp: new Date().toISOString() });
});

// Guarantee all unknown /api/* routes return JSON instead of HTML
app.all("/api/*", (_req: Request, res: Response) => {
  return res.status(404).json({ error: "API endpoint not found." });
});

// Guarantee Express / Multer / body-parser errors on /api/* return JSON instead of HTML
app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
  if (req.path.startsWith("/api/")) {
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status: unknown }).status === "number"
        ? (err as { status: number }).status
        : 500;
    const message = err instanceof Error ? err.message : "Unexpected server error.";
    return res.status(status).json({ error: message });
  }
  return next(err);
});

// Vite Dev / Production Static Serving
export { app };

async function startServer() {
  const port = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV !== "production" && process.env.SERVE_FRONTEND !== "false") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (process.env.SERVE_FRONTEND === "true") {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`DUBBER STUDIOS API listening on 0.0.0.0:${port}`);
  });
}

startServer();
