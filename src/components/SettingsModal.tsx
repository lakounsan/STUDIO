import React from "react";
import {
  X,
  Volume2,
  Sliders,
  Languages,
  Sparkles,
  ShieldCheck,
  Wand2,
  Mic,
  Radio,
  Phone,
  AudioLines,
} from "lucide-react";
import {
  TARGET_LANGUAGES,
  type DubbingSettings,
  type UILanguage,
  type VoiceEffectPreset,
} from "../types/dubbing";
import { UI_COPY } from "../i18n/labels";

interface SettingsModalProps {
  open: boolean;
  settings: DubbingSettings;
  onChange: (next: DubbingSettings) => void;
  onClose: () => void;
}

const GEMINI_VOICES: Array<DubbingSettings["geminiVoiceName"]> = [
  "Kore",
  "Puck",
  "Charon",
  "Fenrir",
  "Zephyr",
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onChange,
  onClose,
}) => {
  if (!open) return null;

  const t = UI_COPY[settings.uiLanguage];
  const currentLang =
    TARGET_LANGUAGES.find((l) => l.code === settings.targetLanguage) || TARGET_LANGUAGES[0];

  const handleLanguageChange = (code: string) => {
    const langObj = TARGET_LANGUAGES.find((l) => l.code === code);
    const firstVoice = langObj?.voices[0]?.id || settings.voiceId;
    onChange({
      ...settings,
      targetLanguage: code,
      voiceId: firstVoice,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-2xl bg-[#121722] border border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div>
            <h2 id="settings-modal-title" className="text-lg font-semibold text-slate-100">
              {t.settingsTitle}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">{t.settingsSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-6 overflow-y-auto">
          {/* UI Language Switch */}
          <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
            <div className="flex items-center gap-2.5">
              <Languages className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="text-sm font-medium text-slate-200">{t.uiLangLabel}</span>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-slate-800 rounded-lg">
              {(["km", "en"] as UILanguage[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onChange({ ...settings, uiLanguage: lang })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    settings.uiLanguage === lang
                      ? "bg-blue-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {lang === "km" ? "ភាសាខ្មែរ" : "English"}
                </button>
              ))}
            </div>
          </div>

          {/* Source & Target Language */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">
                {t.sourceLangLabel}
              </label>
              <select
                value={settings.sourceLanguage}
                onChange={(e) => onChange({ ...settings, sourceLanguage: e.target.value })}
                className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="auto">{t.autoDetect}</option>
                <option value="English">English</option>
                <option value="Khmer">Khmer (ភាសាខ្មែរ)</option>
                <option value="Chinese">Chinese (中文)</option>
                <option value="Thai">Thai (ไทย)</option>
                <option value="Vietnamese">Vietnamese</option>
                <option value="Japanese">Japanese</option>
                <option value="Korean">Korean</option>
                <option value="French">French</option>
                <option value="Spanish">Spanish</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">
                {t.targetLangLabel}
              </label>
              <select
                value={settings.targetLanguage}
                onChange={(e) => handleLanguageChange(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                {TARGET_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {settings.uiLanguage === "km" ? lang.nameKm : lang.nameEn}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Automatic Voice Engine (No API Key) */}
          <div className="space-y-3 pt-2 border-t border-slate-800/80">
            <div className="flex items-center justify-between gap-3">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                {t.ttsModeLabel}
              </label>
              <span className="text-xs text-emerald-400 font-medium">{t.noApiKeyBadge}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onChange({ ...settings, ttsEngine: "auto_neural" })}
                className={`text-left p-3.5 rounded-lg border transition-colors ${
                  settings.ttsEngine === "auto_neural"
                    ? "bg-blue-500/10 border-blue-500 text-slate-100"
                    : "bg-[#0B0E14] border-slate-800 text-slate-400 hover:border-slate-700"
                }`}
              >
                <div className="text-sm font-medium text-slate-100">Auto Neural Voice</div>
                <div className="text-xs text-slate-400 mt-1">{t.ttsAutoDesc}</div>
              </button>

              <button
                type="button"
                onClick={() => onChange({ ...settings, ttsEngine: "gemini_tts" })}
                className={`text-left p-3.5 rounded-lg border transition-colors ${
                  settings.ttsEngine === "gemini_tts"
                    ? "bg-blue-500/10 border-blue-500 text-slate-100"
                    : "bg-[#0B0E14] border-slate-800 text-slate-400 hover:border-slate-700"
                }`}
              >
                <div className="text-sm font-medium text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                  Studio Neural Voice
                </div>
                <div className="text-xs text-slate-400 mt-1">{t.ttsGeminiDesc}</div>
              </button>
            </div>

            {/* Voice Selection & Fine-Tuning */}
            <div className="space-y-4 pt-1">
              {settings.ttsEngine === "auto_neural" ? (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-2">
                    {t.voiceLabel}
                  </label>
                  <select
                    value={settings.voiceId}
                    onChange={(e) => onChange({ ...settings, voiceId: e.target.value })}
                    className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    {currentLang.voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-2">
                    {t.voiceLabel}
                  </label>
                  <select
                    value={settings.geminiVoiceName}
                    onChange={(e) =>
                      onChange({
                        ...settings,
                        geminiVoiceName: e.target.value as DubbingSettings["geminiVoiceName"],
                      })
                    }
                    className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    {GEMINI_VOICES.map((v) => (
                      <option key={v} value={v}>
                        {v} (Studio Neural)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Speech Speed & Voice Pitch Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800/90">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2">
                    <span>{t.speechRateLabel}</span>
                    <span className="font-mono tabular-nums text-blue-400">
                      {settings.speechRate.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label={t.speechRateLabel}
                    min="0.75"
                    max="1.40"
                    step="0.05"
                    value={settings.speechRate}
                    onChange={(e) =>
                      onChange({ ...settings, speechRate: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums mt-1">
                    <span>0.75x</span>
                    <span>1.00x</span>
                    <span>1.40x</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800/90">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2">
                    <span>{t.voicePitchLabel}</span>
                    <div className="flex items-center gap-2">
                      {(settings.voicePitch !== 0 || settings.speechRate !== 1.0) && (
                        <button
                          type="button"
                          onClick={() =>
                            onChange({ ...settings, voicePitch: 0, speechRate: 1.0 })
                          }
                          className="text-[11px] text-slate-400 hover:text-slate-200 underline underline-offset-2"
                        >
                          {t.resetVoiceTuning}
                        </button>
                      )}
                      <span className="font-mono tabular-nums text-blue-400">
                        {settings.voicePitch > 0
                          ? `+${settings.voicePitch.toFixed(1)}`
                          : settings.voicePitch.toFixed(1)}{" "}
                        st
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.voicePitchLabel}
                    min="-6"
                    max="6"
                    step="0.5"
                    value={settings.voicePitch}
                    onChange={(e) =>
                      onChange({ ...settings, voicePitch: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums mt-1">
                    <span>-6 st</span>
                    <span>0 st</span>
                    <span>+6 st</span>
                  </div>
                </div>
              </div>

              {/* Voice Effect Presets */}
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-300 flex items-center gap-2">
                    <Wand2 className="w-3.5 h-3.5 text-blue-400" />
                    {t.voiceEffectLabel}
                  </label>
                  {settings.voiceEffect !== "none" && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...settings, voiceEffect: "none" })}
                      className="text-[11px] text-slate-400 hover:text-slate-200 underline underline-offset-2"
                    >
                      {t.resetVoiceTuning}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        id: "none" as VoiceEffectPreset,
                        label: t.voiceEffectNone,
                        desc: t.voiceEffectNoneDesc,
                        icon: <Volume2 className="w-3.5 h-3.5" />,
                      },
                      {
                        id: "podcast_studio" as VoiceEffectPreset,
                        label: t.voiceEffectPodcast,
                        desc: t.voiceEffectPodcastDesc,
                        icon: <Mic className="w-3.5 h-3.5" />,
                      },
                      {
                        id: "radio" as VoiceEffectPreset,
                        label: t.voiceEffectRadio,
                        desc: t.voiceEffectRadioDesc,
                        icon: <Radio className="w-3.5 h-3.5" />,
                      },
                      {
                        id: "telephone" as VoiceEffectPreset,
                        label: t.voiceEffectTelephone,
                        desc: t.voiceEffectTelephoneDesc,
                        icon: <Phone className="w-3.5 h-3.5" />,
                      },
                      {
                        id: "cinematic_echo" as VoiceEffectPreset,
                        label: t.voiceEffectEcho,
                        desc: t.voiceEffectEchoDesc,
                        icon: <AudioLines className="w-3.5 h-3.5" />,
                      },
                    ] as const
                  ).map((preset) => {
                    const selected = settings.voiceEffect === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onChange({ ...settings, voiceEffect: preset.id })}
                        className={`text-left p-3 rounded-lg border transition-colors ${
                          selected
                            ? "bg-blue-500/10 border-blue-500 text-slate-100"
                            : "bg-[#0B0E14] border-slate-800 text-slate-400 hover:border-slate-700"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                          <span className={selected ? "text-blue-400" : "text-slate-400"}>
                            {preset.icon}
                          </span>
                          <span className="truncate">{preset.label}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-1 leading-snug">
                          {preset.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Audio Stem & Background Music Preservation */}
          <div className="space-y-3 pt-2 border-t border-slate-800/80">
            <label className="text-xs font-medium text-slate-300 flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-blue-400" />
              {t.audioMixLabel}
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onChange({ ...settings, audioMode: "preserve_bgm" })}
                className={`text-left p-3.5 rounded-lg border transition-colors ${
                  settings.audioMode === "preserve_bgm"
                    ? "bg-blue-500/10 border-blue-500 text-slate-100"
                    : "bg-[#0B0E14] border-slate-800 text-slate-400 hover:border-slate-700"
                }`}
              >
                <div className="text-sm font-medium text-slate-100">{t.audioPreserveTitle}</div>
                <div className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {t.audioPreserveDesc}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onChange({ ...settings, audioMode: "mute_original" })}
                className={`text-left p-3.5 rounded-lg border transition-colors ${
                  settings.audioMode === "mute_original"
                    ? "bg-blue-500/10 border-blue-500 text-slate-100"
                    : "bg-[#0B0E14] border-slate-800 text-slate-400 hover:border-slate-700"
                }`}
              >
                <div className="text-sm font-medium text-slate-100">{t.audioMuteTitle}</div>
                <div className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {t.audioMuteDesc}
                </div>
              </button>
            </div>

            {/* Volume Controls + Auto Timing Sync */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              {settings.audioMode === "preserve_bgm" && (
                <div>
                  <div className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2">
                    <span>{t.bgVolumeLabel}</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(settings.bgVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={settings.bgVolume}
                    onChange={(e) =>
                      onChange({ ...settings, bgVolume: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between text-xs font-medium text-slate-300 mb-2">
                  <span>{t.voiceVolumeLabel}</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {Math.round(settings.voiceVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.6"
                  max="1.4"
                  step="0.05"
                  value={settings.voiceVolume}
                  onChange={(e) =>
                    onChange({ ...settings, voiceVolume: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800 cursor-pointer mt-2">
              <input
                type="checkbox"
                checked={settings.syncTiming}
                onChange={(e) => onChange({ ...settings, syncTiming: e.target.checked })}
                className="mt-0.5 w-4 h-4 accent-blue-500 rounded"
              />
              <div>
                <div className="text-sm font-medium text-slate-100 flex items-center gap-2">
                  <Sliders className="w-3.5 h-3.5 text-blue-400" />
                  {t.timingSyncLabel}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">{t.timingSyncDesc}</div>
              </div>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-4 border-t border-slate-800 bg-[#0E131D]">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            {t.saveClose}
          </button>
        </div>
      </div>
    </div>
  );
};
