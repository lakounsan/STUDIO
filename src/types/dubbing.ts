export type UILanguage = "km" | "en";

export type AudioMode = "preserve_bgm" | "mute_original";

export type TTSEngine = "auto_neural" | "gemini_tts";

export type VoiceEffectPreset =
  | "none"
  | "podcast_studio"
  | "radio"
  | "telephone"
  | "cinematic_echo";

export type HumFilterMode = "off" | "50hz" | "60hz";

export type DubbingStage =
  | "idle"
  | "uploaded"
  | "extract_srt"
  | "translate_srt"
  | "synthesize_tts"
  | "mix_export"
  | "completed"
  | "stopped"
  | "error";

export type PronunciationCategory = "brand" | "acronym" | "name" | "custom";

export interface PronunciationEntry {
  id: string;
  term: string;
  phonetic: string;
  category: PronunciationCategory;
  caseSensitive: boolean;
  enabled: boolean;
  notes?: string;
}

export interface DubbingSettings {
  uiLanguage: UILanguage;
  sourceLanguage: string;
  targetLanguage: string;
  voiceId: string;
  geminiVoiceName: "Kore" | "Puck" | "Charon" | "Fenrir" | "Zephyr";
  ttsEngine: TTSEngine;
  speechRate: number; // 0.75 to 1.40
  voicePitch: number; // -6 to +6 semitones
  voiceEffect: VoiceEffectPreset;
  syncTiming: boolean;
  audioMode: AudioMode;
  bgVolume: number; // 0.0 to 1.5 (Original Background Music)
  sfxVolume: number; // 0.0 to 1.5 (Original Sound Effects)
  voiceVolume: number; // 0.0 to 1.5 (Synthesized Voiceover)
  bgmMuted: boolean;
  sfxMuted: boolean;
  voiceMuted: boolean;
  duckingRatio: number; // 1.0 (off) to 8.0 (strong sidechain ducking)
  highPassHz: number; // 20 (off) to 400 Hz low-cut filter
  lowPassHz: number; // 2500 to 16000 (off) Hz high-cut filter
  humFilter: HumFilterMode; // 50Hz / 60Hz AC hum notch reduction
  vocalBandBoost: number; // 0 to 12 dB vocal range isolation before transcription/TTS
  pronunciationGlossary: PronunciationEntry[];
}

export interface SubtitleCue {
  index: number;
  startMs: number;
  endMs: number;
  startTime: string;
  endTime: string;
  originalText: string;
  translatedText: string;
  speechRate?: number; // per-cue override (0.60 to 1.60)
  voicePitch?: number; // per-cue override (-6 to +6 semitones)
  actualSpeechMs?: number;
  tempoApplied?: number;
  audioReady?: boolean;
}

export interface VideoMetadata {
  videoId: string;
  filename: string;
  fileSize: number;
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
  channels: number;
  previewUrl: string;
  waveformPeaks: number[];
}

export interface DubJobSnapshot {
  jobId: string;
  videoId: string;
  stage: DubbingStage;
  progress: number;
  message: string;
  messageKm: string;
  cues: SubtitleCue[];
  originalSrt: string;
  translatedSrt: string;
  dubbedVideoUrl?: string;
  backgroundAudioUrl?: string;
  error?: string;
}

export interface BatchTranslationCueItem {
  index: number;
  translatedText: string;
}

export interface BatchTranslationResponse {
  results: Record<string, BatchTranslationCueItem[]>;
  errors?: Record<string, string>;
}

export interface LanguageOption {
  code: string;
  nameEn: string;
  nameKm: string;
  voices: { id: string; label: string; gender: "Female" | "Male" }[];
}

export const TARGET_LANGUAGES: LanguageOption[] = [
  {
    code: "km",
    nameEn: "Khmer (Cambodia)",
    nameKm: "ភាសាខ្មែរ (Khmer)",
    voices: [
      { id: "km-KH-SreymomNeural", label: "Sreymom (Female Neural)", gender: "Female" },
      { id: "km-KH-PisethNeural", label: "Piseth (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "en",
    nameEn: "English (US)",
    nameKm: "ភាសាអង់គ្លេស (English)",
    voices: [
      { id: "en-US-AriaNeural", label: "Aria (Female Neural)", gender: "Female" },
      { id: "en-US-AndrewNeural", label: "Andrew (Male Neural)", gender: "Male" },
      { id: "en-US-JennyNeural", label: "Jenny (Female Warm)", gender: "Female" },
      { id: "en-US-GuyNeural", label: "Guy (Male Narrator)", gender: "Male" },
    ],
  },
  {
    code: "th",
    nameEn: "Thai",
    nameKm: "ភាសាថៃ (Thai)",
    voices: [
      { id: "th-TH-PremwadeeNeural", label: "Premwadee (Female Neural)", gender: "Female" },
      { id: "th-TH-NiwatNeural", label: "Niwat (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "vi",
    nameEn: "Vietnamese",
    nameKm: "ភាសាវៀតណាម (Vietnamese)",
    voices: [
      { id: "vi-VN-HoaiMyNeural", label: "HoaiMy (Female Neural)", gender: "Female" },
      { id: "vi-VN-NamMinhNeural", label: "NamMinh (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "zh",
    nameEn: "Chinese (Mandarin)",
    nameKm: "ភាសាចិន (Chinese)",
    voices: [
      { id: "zh-CN-XiaoxiaoNeural", label: "Xiaoxiao (Female Neural)", gender: "Female" },
      { id: "zh-CN-YunxiNeural", label: "Yunxi (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "ja",
    nameEn: "Japanese",
    nameKm: "ភាសាជប៉ុន (Japanese)",
    voices: [
      { id: "ja-JP-NanamiNeural", label: "Nanami (Female Neural)", gender: "Female" },
      { id: "ja-JP-KeitaNeural", label: "Keita (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "ko",
    nameEn: "Korean",
    nameKm: "ភាសាកូរ៉េ (Korean)",
    voices: [
      { id: "ko-KR-SunHiNeural", label: "SunHi (Female Neural)", gender: "Female" },
      { id: "ko-KR-InJoonNeural", label: "InJoon (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "fr",
    nameEn: "French",
    nameKm: "ភាសាបារាំង (French)",
    voices: [
      { id: "fr-FR-DeniseNeural", label: "Denise (Female Neural)", gender: "Female" },
      { id: "fr-FR-HenriNeural", label: "Henri (Male Neural)", gender: "Male" },
    ],
  },
  {
    code: "es",
    nameEn: "Spanish",
    nameKm: "ភាសាអេស្ប៉ាញ (Spanish)",
    voices: [
      { id: "es-ES-ElviraNeural", label: "Elvira (Female Neural)", gender: "Female" },
      { id: "es-ES-AlvaroNeural", label: "Alvaro (Male Neural)", gender: "Male" },
    ],
  },
];

export const DEFAULT_SETTINGS: DubbingSettings = {
  uiLanguage: "km",
  sourceLanguage: "auto",
  targetLanguage: "km",
  voiceId: "km-KH-SreymomNeural",
  geminiVoiceName: "Kore",
  ttsEngine: "auto_neural",
  speechRate: 1.0,
  voicePitch: 0,
  voiceEffect: "none",
  syncTiming: true,
  audioMode: "preserve_bgm",
  bgVolume: 0.72,
  sfxVolume: 0.85,
  voiceVolume: 1.08,
  bgmMuted: false,
  sfxMuted: false,
  voiceMuted: false,
  duckingRatio: 5.0,
  highPassHz: 20,
  lowPassHz: 16000,
  humFilter: "off",
  vocalBandBoost: 0,
  pronunciationGlossary: [],
};
