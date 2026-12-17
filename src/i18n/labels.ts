import type { UILanguage } from "../types/dubbing";

export const UI_COPY: Record<
  UILanguage,
  {
    navStudio: string;
    navSubtitles: string;
    navMix: string;
    navExport: string;
    importVideo: string;
    replaceVideo: string;
    settings: string;
    start: string;
    stop: string;
    stageExtract: string;
    stageTranslate: string;
    stageTts: string;
    stageMix: string;
    dropTitle: string;
    dropSubtitle: string;
    dropHint: string;
    originalVideo: string;
    dubbedMp4: string;
    subtitleOverlay: string;
    downloadMp4: string;
    downloadOrigSrt: string;
    downloadTransSrt: string;
    downloadBgWav: string;
    tabCues: string;
    tabRawSrt: string;
    tabTiming: string;
    tabGlossary: string;
    glossaryTitle: string;
    glossaryDesc: string;
    glossaryScanBtn: string;
    glossaryScanning: string;
    glossaryScanNoCues: string;
    glossaryTermLabel: string;
    glossaryTermPlaceholder: string;
    glossaryPhoneticLabel: string;
    glossaryPhoneticPlaceholder: string;
    glossaryAiSuggest: string;
    glossaryCategoryBrand: string;
    glossaryCategoryAcronym: string;
    glossaryCategoryName: string;
    glossaryCategoryCustom: string;
    glossaryCaseSensitive: string;
    glossaryAddBtn: string;
    glossaryEmptyTitle: string;
    glossaryEmptyBody: string;
    glossaryQuickExamples: string;
    glossaryMatches: string;
    glossaryPreviewVoice: string;
    glossaryNoSuggestions: string;
    glossaryAddedCount: string;
    cueRateLabel: string;
    cuePitchLabel: string;
    cueResetCadence: string;
    cueAuditionTitle: string;
    applyRemix: string;
    emptyCuesTitle: string;
    emptyCuesBody: string;
    bgmPreserved: string;
    bgmMuted: string;
    trackOriginalBg: string;
    trackDubbedVoice: string;
    timelineZoomLabel: string;
    timelineFitView: string;
    timelineZoomHint: string;
    timelineSnapPlayhead: string;
    timelineCueSelected: string;
    timelineShiftCue: string;
    timelineSetStart: string;
    timelineSetEnd: string;
    timelineApplyTiming: string;
    timelineDragHint: string;
    settingsTitle: string;
    settingsSubtitle: string;
    targetLangLabel: string;
    sourceLangLabel: string;
    autoDetect: string;
    voiceLabel: string;
    ttsModeLabel: string;
    ttsAutoDesc: string;
    ttsGeminiDesc: string;
    audioMixLabel: string;
    audioPreserveTitle: string;
    audioPreserveDesc: string;
    audioMuteTitle: string;
    audioMuteDesc: string;
    timingSyncLabel: string;
    timingSyncDesc: string;
    bgVolumeLabel: string;
    voiceVolumeLabel: string;
    speechRateLabel: string;
    voicePitchLabel: string;
    resetVoiceTuning: string;
    voiceEffectLabel: string;
    voiceEffectNone: string;
    voiceEffectNoneDesc: string;
    voiceEffectPodcast: string;
    voiceEffectPodcastDesc: string;
    voiceEffectRadio: string;
    voiceEffectRadioDesc: string;
    voiceEffectTelephone: string;
    voiceEffectTelephoneDesc: string;
    voiceEffectEcho: string;
    voiceEffectEchoDesc: string;
    audioMixerBtn: string;
    mixerTitle: string;
    mixerSubtitle: string;
    mixerChannelBgm: string;
    mixerChannelBgmDesc: string;
    mixerChannelSfx: string;
    mixerChannelSfxDesc: string;
    mixerChannelVoice: string;
    mixerChannelVoiceDesc: string;
    mixerDuckingLabel: string;
    mixerDuckingDesc: string;
    mixerPresetsLabel: string;
    mixerApplyRender: string;
    mixerDone: string;
    mixerMutedHint: string;
    filterSectionTitle: string;
    filterSectionDesc: string;
    filterPresetFlat: string;
    filterPresetVocal: string;
    filterPresetDeHum: string;
    filterPresetClean: string;
    filterHighPassLabel: string;
    filterLowPassLabel: string;
    filterVocalIsoLabel: string;
    filterHumLabel: string;
    filterHumOff: string;
    filterHum50: string;
    filterHum60: string;
    filterVocalBandTag: string;
    uiLangLabel: string;
    saveClose: string;
    noApiKeyBadge: string;
    batchCompareBtn: string;
    batchTitle: string;
    batchSubtitle: string;
    batchSelectLangs: string;
    batchRunBtn: string;
    batchRunning: string;
    batchExtractBtn: string;
    batchExtracting: string;
    batchPasteToggle: string;
    batchPastePlaceholder: string;
    batchLoadPastedBtn: string;
    batchSearchPlaceholder: string;
    batchWarningsOnly: string;
    batchColSource: string;
    batchFitOk: string;
    batchFitTight: string;
    batchFitOver: string;
    batchUseLanguage: string;
    batchRenderLanguage: string;
    batchDownloadSrt: string;
    batchAuditionLine: string;
    batchActiveTag: string;
    batchEmptyTitle: string;
    batchEmptyNoVideo: string;
    batchEmptyWithVideo: string;
    batchNoMatches: string;
    batchAppliedToast: string;
    batchSelectPrompt: string;
    batchClose: string;
  }
> = {
  km: {
    navStudio: "ស្ទូឌីយោ",
    navSubtitles: "អត្ថបទ SRT",
    navMix: "សំឡេង & ភ្លេង",
    navExport: "ទាញយក MP4",
    importVideo: "នាំចូលវីដេអូ",
    replaceVideo: "ប្តូរវីដេអូ",
    settings: "ការកំណត់",
    start: "ចាប់ផ្តើម",
    stop: "បញ្ឈប់",
    stageExtract: "១. ទាញយក SRT",
    stageTranslate: "២. បកប្រែអត្ថបទ",
    stageTts: "៣. បង្កើតសំឡេង Auto",
    stageMix: "៤. ផ្តុំសំឡេង & MP4",
    dropTitle: "នាំចូលវីដេអូដើម្បីចាប់ផ្តើម AI Dubbing",
    dropSubtitle: "ទម្លាក់ឯកសារ MP4, MOV, WebM ឬ MKV នៅទីនេះ ឬចុចប៊ូតុងខាងក្រោម",
    dropHint: "បំបែកសំឡេងជា SRT · បកប្រែ · បង្កើតសំឡេងស្វ័យប្រវត្តិ (មិនបាច់ប្រើ API Key) · រក្សាភ្លេង Background",
    originalVideo: "វីដេអូដើម",
    dubbedMp4: "វីដេអូបញ្ចូលសំឡេងថ្មី (MP4)",
    subtitleOverlay: "បង្ហាញអក្សររត់",
    downloadMp4: "ទាញយកវីដេអូ MP4",
    downloadOrigSrt: "ទាញយក SRT ដើម",
    downloadTransSrt: "ទាញយក SRT បកប្រែ",
    downloadBgWav: "ទាញយកភ្លេង Background",
    tabCues: "កែសម្រួលឃ្លា",
    tabRawSrt: "ឯកសារ SRT",
    tabTiming: "ចន្លោះពេល Timing",
    tabGlossary: "វចនានុក្រមសំឡេង",
    glossaryTitle: "វចនានុក្រមការអានសំឡេង AI",
    glossaryDesc: "កំណត់របៀបអានតាមសូរស័ព្ទសម្រាប់ឈ្មោះម៉ាក ឬអក្សរកាត់ (អនុវត្តតែលើសំឡេង TTS ដោយរក្សាអក្សរ SRT ដើម)",
    glossaryScanBtn: "AI ស្វែងរកពី SRT",
    glossaryScanning: "កំពុងវិភាគ...",
    glossaryScanNoCues: "នាំចូលវីដេអូ និងទាញយក SRT ជាមុន ដើម្បីឱ្យ AI ស្វែងរកឈ្មោះម៉ាក និងអក្សរកាត់",
    glossaryTermLabel: "ឈ្មោះម៉ាក ឬអក្សរកាត់",
    glossaryTermPlaceholder: "ឧ. NVIDIA, API, SaaS",
    glossaryPhoneticLabel: "ការអានតាមសូរស័ព្ទ (Phonetic)",
    glossaryPhoneticPlaceholder: "ឧ. អ៊ែន-វី-ឌៀ, អេ-ភី-អាយ",
    glossaryAiSuggest: "AI ណែនាំ",
    glossaryCategoryBrand: "ម៉ាក",
    glossaryCategoryAcronym: "អក្សរកាត់",
    glossaryCategoryName: "ឈ្មោះ",
    glossaryCategoryCustom: "ផ្ទាល់ខ្លួន",
    glossaryCaseSensitive: "ប្រកាន់អក្សរធំ/តូច",
    glossaryAddBtn: "បន្ថែមច្បាប់",
    glossaryEmptyTitle: "មិនទាន់មានច្បាប់កំណត់សំឡេងទេ",
    glossaryEmptyBody: "បន្ថែមឈ្មោះម៉ាក ឬអក្សរកាត់ខាងលើ ដើម្បីឱ្យសំឡេង AI អានបានត្រឹមត្រូវ ឬប្រើ AI ស្វែងរកដោយស្វ័យប្រវត្តិ។",
    glossaryQuickExamples: "ឧទាហរណ៍រហ័ស៖",
    glossaryMatches: "ត្រូវគ្នា",
    glossaryPreviewVoice: "ស្តាប់សាកល្បងសំឡេង",
    glossaryNoSuggestions: "AI រកមិនឃើញឈ្មោះម៉ាក ឬអក្សរកាត់ថ្មីបន្ថែមនៅក្នុងអត្ថបទ SRT ទេ។",
    glossaryAddedCount: "បានបន្ថែមការណែនាំពី AI",
    cueRateLabel: "ល្បឿន",
    cuePitchLabel: "កម្រិតសំឡេង",
    cueResetCadence: "លំនាំដើម",
    cueAuditionTitle: "ស្តាប់សាកល្បងសំឡេងឃ្លានេះ",
    applyRemix: "បង្កើត MP4 ឡើងវិញ",
    emptyCuesTitle: "មិនទាន់មានទិន្នន័យចំណងជើងរង (SRT)",
    emptyCuesBody: "សូមនាំចូលវីដេអូ រួចចុចប៊ូតុង «ចាប់ផ្តើម» ដើម្បីទាញយកអត្ថបទ និងបញ្ចូលសំឡេងថ្មីដោយស្វ័យប្រវត្តិ។",
    bgmPreserved: "រក្សាភ្លេង Background & Effect (លុបសំឡេងនិយាយដើម)",
    bgmMuted: "បិទសំឡេងដើមទាំងស្រុង (Mute Original)",
    trackOriginalBg: "ភ្លេង Background & Effect",
    trackDubbedVoice: "សំឡេង Dubbed ថ្មី",
    timelineZoomLabel: "ពង្រីក",
    timelineFitView: "សមល្មម (1x)",
    timelineZoomHint: "Pinch ឬ Ctrl+Scroll ដើម្បីពង្រីក",
    timelineSnapPlayhead: "រំកិលទៅ Playhead",
    timelineCueSelected: "ឃ្លាដែលបានជ្រើស",
    timelineShiftCue: "រំកិលឃ្លា",
    timelineSetStart: "ចាប់ផ្តើមត្រង់ Playhead",
    timelineSetEnd: "បញ្ចប់ត្រង់ Playhead",
    timelineApplyTiming: "អនុវត្ត Timing & ផលិត MP4",
    timelineDragHint: "អូសឃ្លា ឬគែមឆ្វេង/ស្តាំ ដើម្បីកែចន្លោះពេល",
    settingsTitle: "ការកំណត់ AI Dubber",
    settingsSubtitle: "កំណត់ភាសា សំឡេងស្វ័យប្រវត្តិ ការតម្រឹម Timing និងការរក្សាភ្លេង Background",
    targetLangLabel: "ភាសាសម្រាប់បកប្រែ និងបញ្ចូលសំឡេង",
    sourceLangLabel: "ភាសានៅក្នុងវីដេអូដើម",
    autoDetect: "ស្គាល់ភាសាដោយស្វ័យប្រវត្តិ (Auto Detect)",
    voiceLabel: "ជ្រើសរើសសំឡេង (Voice)",
    ttsModeLabel: "ម៉ាស៊ីនបង្កើតសំឡេង (Text-to-Speech)",
    ttsAutoDesc: "បង្កើតសំឡេង Neural ដោយស្វ័យប្រវត្តិ — មិនត្រូវការ API Key",
    ttsGeminiDesc: "សំឡេង Gemini Studio Neural (ប្រព័ន្ធស្វ័យប្រវត្តិ)",
    audioMixLabel: "ការគ្រប់គ្រងសំឡេងដើម & Background",
    audioPreserveTitle: "លុបសំឡេងនិយាយដើម · រក្សាភ្លេង & Effect នៅដដែល",
    audioPreserveDesc: "បំបាត់សំឡេងមនុស្សនិយាយដើម ហើយរក្សាភ្លេង Background និង Sound Effect លាយជាមួយសំឡេងថ្មី",
    audioMuteTitle: "បិទសំឡេងដើមទាំងស្រុង (Mute Original)",
    audioMuteDesc: "លុបសំឡេងដើម ១០០% ដោយទុកតែសំឡេងបញ្ចូលថ្មីប៉ុណ្ណោះ",
    timingSyncLabel: "តម្រឹមចន្លោះពេល (Auto Timing Sync)",
    timingSyncDesc: "កែសម្រួលល្បឿនសំឡេងដោយស្វ័យប្រវត្តិឱ្យស៊ីគ្នានឹងចន្លោះពេលវីដេអូ",
    bgVolumeLabel: "កម្រិតសំឡេងភ្លេង Background",
    voiceVolumeLabel: "កម្រិតសំឡេងនិយាយថ្មី",
    speechRateLabel: "ល្បឿននិយាយ (Speed)",
    voicePitchLabel: "កម្រិតសំឡេងខ្ពស់/ទាប (Pitch)",
    resetVoiceTuning: "កំណត់លំនាំដើម",
    voiceEffectLabel: "បែបផែនសំឡេងនិយាយ (Voice Effect Preset)",
    voiceEffectNone: "ធម្មជាតិ (Natural)",
    voiceEffectNoneDesc: "សំឡេងស្អាតធម្មតា មិនបន្ថែម Effect",
    voiceEffectPodcast: "Podcast Studio",
    voiceEffectPodcastDesc: "សំឡេងកក់ក្តៅ ច្បាស់ និងធ្ងន់បែបស្ទូឌីយោ",
    voiceEffectRadio: "វិទ្យុ (Radio)",
    voiceEffectRadioDesc: "សំឡេងផ្សាយវិទ្យុ FM ច្បាស់មុត",
    voiceEffectTelephone: "ទូរស័ព្ទ (Telephone)",
    voiceEffectTelephoneDesc: "សំឡេងបែបហៅទូរស័ព្ទចាស់ (300Hz–3.2kHz)",
    voiceEffectEcho: "Cinematic Echo",
    voiceEffectEchoDesc: "សំឡេងលាន់រំពងបែបភាពយន្ត និងសាលធំ",
    audioMixerBtn: "លាយសំឡេង",
    mixerTitle: "ឧបករណ៍លាយសំឡេងកម្រិតខ្ពស់ (Audio Mixer)",
    mixerSubtitle: "កែសម្រួលកម្រិតសំឡេងដាច់ដោយឡែកសម្រាប់ភ្លេង Background, Sound Effects និងសំឡេង Dubbing ថ្មី",
    mixerChannelBgm: "ភ្លេង Background ដើម (BGM)",
    mixerChannelBgmDesc: "ស្រទាប់ភ្លេង និងបាសដែលរក្សាទុកពីវីដេអូដើម",
    mixerChannelSfx: "សំឡេង Effect (SFX)",
    mixerChannelSfxDesc: "សំឡេងបែបផែន និងបរិយាកាសជុំវិញ",
    mixerChannelVoice: "សំឡេងបញ្ចូលថ្មី (Voiceover)",
    mixerChannelVoiceDesc: "សំឡេង Text-to-Speech ដែលបានបង្កើតថ្មី",
    mixerDuckingLabel: "បន្ថយភ្លេងស្វ័យប្រវត្តិពេលមានសំឡេងនិយាយ (Auto-Ducking)",
    mixerDuckingDesc: "បន្ថយកម្រិត BGM & SFX ដោយស្វ័យប្រវត្តិនៅពេលសំឡេង Dubbing កំពុងនិយាយ",
    mixerPresetsLabel: "ការកំណត់រហ័ស (Presets)",
    mixerApplyRender: "អនុវត្ត & ផលិត MP4 ឡើងវិញ",
    mixerDone: "រក្សាទុក & បិទ",
    mixerMutedHint: "បើកមុខងារ «រក្សាភ្លេង Background» ដើម្បីប្រើកម្រិត BGM & SFX",
    filterSectionTitle: "តម្រងប្រេកង់ & កាត់សំឡេងរំខាន (Pre-TTS EQ)",
    filterSectionDesc: "ញែកជួរសំឡេងមនុស្សនិយាយ ឬកាត់សំឡេងងំ/សំឡេងរំខានមុនពេលបំប្លែង SRT & TTS",
    filterPresetFlat: "ធម្មតា (Off)",
    filterPresetVocal: "ញែកសំឡេងនិយាយ",
    filterPresetDeHum: "កាត់សំឡេងងំ (Hum)",
    filterPresetClean: "សំអាតការសន្ទនា",
    filterHighPassLabel: "កាត់សំឡេងបាសទាប (High-Pass)",
    filterLowPassLabel: "កាត់សំឡេងស្រួច/ខ្សៀវ (Low-Pass)",
    filterVocalIsoLabel: "បង្កើនជួរសំឡេងនិយាយ (300Hz–3.4kHz)",
    filterHumLabel: "កាត់សំឡេងងំភ្លើង AC (Hum Notch)",
    filterHumOff: "បិទ",
    filterHum50: "50 Hz (អាស៊ី/អឺរ៉ុប)",
    filterHum60: "60 Hz (អាមេរិក)",
    filterVocalBandTag: "ជួរសំឡេងមនុស្ស",
    uiLangLabel: "ភាសាកម្មវិធី (Interface)",
    saveClose: "រក្សាទុកការកំណត់",
    noApiKeyBadge: "ស្វ័យប្រវត្តិ · មិនប្រើ API Key",
    batchCompareBtn: "ប្រៀបធៀបភាសា",
    batchTitle: "ប្រៀបធៀបការបកប្រែច្រើនភាសាព្រមគ្នា (Batch Translation Preview)",
    batchSubtitle: "ប្រៀបធៀបឃ្លាបកប្រែ ការតម្រឹមចន្លោះពេល និងស្តាប់សំឡេងសាកល្បងជាច្រើនភាសា មុនពេលផលិត MP4",
    batchSelectLangs: "ជ្រើសរើសភាសាដើម្បីប្រៀបធៀប (អតិបរមា ៥)",
    batchRunBtn: "បកប្រែភាសាដែលបានជ្រើស",
    batchRunning: "កំពុងបកប្រែ...",
    batchExtractBtn: "ទាញយក SRT ពីវីដេអូ (មុន Render)",
    batchExtracting: "កំពុងទាញយក SRT...",
    batchPasteToggle: "បញ្ចូលអត្ថបទ SRT",
    batchPastePlaceholder: "បិទភ្ជាប់អត្ថបទ SRT ឬឃ្លាមួយជួរៗ នៅទីនេះ...",
    batchLoadPastedBtn: "ផ្ទុកឃ្លាអត្ថបទ",
    batchSearchPlaceholder: "ស្វែងរកឃ្លា ឬការបកប្រែ...",
    batchWarningsOnly: "បង្ហាញតែឃ្លាដែលវែងជាងចន្លោះពេល",
    batchColSource: "អត្ថបទដើម",
    batchFitOk: "សមល្មម",
    batchFitTight: "តឹងបន្តិច",
    batchFitOver: "វែងពេក",
    batchUseLanguage: "ជ្រើសយកភាសានេះ",
    batchRenderLanguage: "ផលិត MP4",
    batchDownloadSrt: "ទាញយក .SRT",
    batchAuditionLine: "ស្តាប់សាកល្បងសំឡេង",
    batchActiveTag: "កំពុងប្រើ",
    batchEmptyTitle: "មិនទាន់មានឃ្លាអត្ថបទ SRT សម្រាប់ប្រៀបធៀបទេ",
    batchEmptyNoVideo: "សូមនាំចូលវីដេអូ ឬបិទភ្ជាប់អត្ថបទ SRT ខាងក្រោម ដើម្បីប្រៀបធៀបការបកប្រែច្រើនភាសាព្រមគ្នា។",
    batchEmptyWithVideo: "ទាញយកអត្ថបទ SRT ពីវីដេអូជាមុនសិន ដើម្បីប្រៀបធៀបការបកប្រែជាច្រើនភាសាមុនពេលផលិត MP4។",
    batchNoMatches: "រកមិនឃើញឃ្លាដែលត្រូវនឹងការស្វែងរកទេ។",
    batchAppliedToast: "បានអនុវត្តការបកប្រែទៅក្នុង Subtitle Editor",
    batchSelectPrompt: "ចុច «បកប្រែភាសាដែលបានជ្រើស» ដើម្បីមើលការប្រៀបធៀប",
    batchClose: "បិទ",
  },
  en: {
    navStudio: "Studio",
    navSubtitles: "SRT Script",
    navMix: "Audio Mix",
    navExport: "Export MP4",
    importVideo: "Import Video",
    replaceVideo: "Replace Video",
    settings: "Settings",
    start: "Start",
    stop: "Stop",
    stageExtract: "1. Extract SRT",
    stageTranslate: "2. Translate",
    stageTts: "3. Auto Voice TTS",
    stageMix: "4. Mix & MP4",
    dropTitle: "Import a video to start AI Dubbing",
    dropSubtitle: "Drop an MP4, MOV, WebM, or MKV file here or click below to browse",
    dropHint: "SRT Extraction · Translation · Automatic TTS (No API Key) · Background Music & SFX Preserved",
    originalVideo: "Original Video",
    dubbedMp4: "Dubbed MP4",
    subtitleOverlay: "Subtitles",
    downloadMp4: "Download MP4",
    downloadOrigSrt: "Original .SRT",
    downloadTransSrt: "Translated .SRT",
    downloadBgWav: "Background .WAV",
    tabCues: "Subtitle Editor",
    tabRawSrt: "Raw SRT",
    tabTiming: "Timing & Sync",
    tabGlossary: "Glossary",
    glossaryTitle: "AI Pronunciation Glossary",
    glossaryDesc: "Define custom phonetic spellings for brands and acronyms. Applied to dubbed speech while keeping visual subtitles clean.",
    glossaryScanBtn: "AI Scan Subtitles",
    glossaryScanning: "Scanning...",
    glossaryScanNoCues: "Extract subtitles first so AI can detect brand names and acronyms automatically",
    glossaryTermLabel: "Brand / Acronym",
    glossaryTermPlaceholder: "e.g. NVIDIA, API, SaaS",
    glossaryPhoneticLabel: "Phonetic Spelling",
    glossaryPhoneticPlaceholder: "e.g. En-vid-ee-uh, A P I",
    glossaryAiSuggest: "AI Suggest",
    glossaryCategoryBrand: "Brand",
    glossaryCategoryAcronym: "Acronym",
    glossaryCategoryName: "Name",
    glossaryCategoryCustom: "Custom",
    glossaryCaseSensitive: "Case-sensitive",
    glossaryAddBtn: "Add Rule",
    glossaryEmptyTitle: "No pronunciation rules yet",
    glossaryEmptyBody: "Add brand names or acronyms above so TTS speaks them accurately, or scan your extracted subtitles with AI.",
    glossaryQuickExamples: "Quick starters:",
    glossaryMatches: "matches",
    glossaryPreviewVoice: "Preview pronunciation",
    glossaryNoSuggestions: "No additional brand names or acronyms detected in the current subtitles.",
    glossaryAddedCount: "AI added suggestions",
    cueRateLabel: "Rate",
    cuePitchLabel: "Pitch",
    cueResetCadence: "Default",
    cueAuditionTitle: "Preview cue voice with current cadence",
    applyRemix: "Re-Render MP4",
    emptyCuesTitle: "No subtitle cues extracted yet",
    emptyCuesBody: "Import a video and click Start to extract SRT dialogue, translate, and synthesize timing-synced dubbing automatically.",
    bgmPreserved: "Background Music & SFX Preserved (Dialogue Removed)",
    bgmMuted: "Original Audio Muted (Voiceover Only)",
    trackOriginalBg: "Background Music & SFX",
    trackDubbedVoice: "Dubbed Voice Track",
    timelineZoomLabel: "Zoom",
    timelineFitView: "Fit (1x)",
    timelineZoomHint: "Pinch or Ctrl+Scroll to zoom",
    timelineSnapPlayhead: "Center playhead",
    timelineCueSelected: "Selected cue",
    timelineShiftCue: "Nudge",
    timelineSetStart: "Start at playhead",
    timelineSetEnd: "End at playhead",
    timelineApplyTiming: "Apply Timing & Re-Render",
    timelineDragHint: "Drag cue or edges for frame-accurate alignment",
    settingsTitle: "AI Dubber Settings",
    settingsSubtitle: "Configure target language, automatic zero-key voice, timing sync, and background stem mixing",
    targetLangLabel: "Target Dubbing Language",
    sourceLangLabel: "Original Video Language",
    autoDetect: "Auto Detect Spoken Language",
    voiceLabel: "Voice Persona",
    ttsModeLabel: "Voice Synthesis Engine",
    ttsAutoDesc: "Automatic Neural Voices — Zero API Key Required",
    ttsGeminiDesc: "Gemini Studio Neural Voice",
    audioMixLabel: "Original Audio & Background Stem",
    audioPreserveTitle: "Delete Dialogue · Keep Background Music & SFX",
    audioPreserveDesc: "Suppresses original speech while preserving background music and sound effects underneath the new voice",
    audioMuteTitle: "Mute Original Audio Completely",
    audioMuteDesc: "Silences 100% of original video audio and outputs only the new dubbed voiceover",
    timingSyncLabel: "Automatic Timing Sync",
    timingSyncDesc: "Automatically adjusts cue tempo so dubbed speech fits cleanly inside each SRT window",
    bgVolumeLabel: "Background Music Volume",
    voiceVolumeLabel: "Dubbed Voice Volume",
    speechRateLabel: "Speech Speed",
    voicePitchLabel: "Voice Pitch",
    resetVoiceTuning: "Reset",
    voiceEffectLabel: "Voice Effect Preset",
    voiceEffectNone: "Natural (Off)",
    voiceEffectNoneDesc: "Clean unprocessed dubbed voice",
    voiceEffectPodcast: "Podcast Studio",
    voiceEffectPodcastDesc: "Warm bass boost, vocal clarity & studio compression",
    voiceEffectRadio: "Radio",
    voiceEffectRadioDesc: "Vintage FM broadcast EQ & announcer punch",
    voiceEffectTelephone: "Telephone",
    voiceEffectTelephoneDesc: "Classic narrowband 300Hz–3.2kHz handset filter",
    voiceEffectEcho: "Cinematic Echo",
    voiceEffectEchoDesc: "Spacious atmospheric hall delay & warmth",
    audioMixerBtn: "Audio Mix",
    mixerTitle: "Advanced Audio Mixer",
    mixerSubtitle: "Fine-tune individual gain levels for original background music, sound effects, and synthesized voiceover",
    mixerChannelBgm: "Original Background Music",
    mixerChannelBgmDesc: "Preserved harmonic music bed & low-mid ambience",
    mixerChannelSfx: "Sound Effects (SFX)",
    mixerChannelSfxDesc: "Preserved foley, impacts & high-frequency ambience",
    mixerChannelVoice: "Synthesized Voiceover",
    mixerChannelVoiceDesc: "Timing-synced AI dubbed speech track",
    mixerDuckingLabel: "Auto-Ducking Under Voice",
    mixerDuckingDesc: "Automatically dips BGM & SFX whenever the dubbed voiceover speaks",
    mixerPresetsLabel: "Quick Mix Presets",
    mixerApplyRender: "Apply Mix & Re-Render MP4",
    mixerDone: "Save & Close",
    mixerMutedHint: "Switch to Preserve Music & SFX mode to activate BGM & SFX channels",
    filterSectionTitle: "Frequency Filter & Pre-TTS Cleanup",
    filterSectionDesc: "Isolate vocal ranges or notch out background AC hum before transcription & TTS synthesis",
    filterPresetFlat: "Flat (Off)",
    filterPresetVocal: "Isolate Vocals",
    filterPresetDeHum: "De-Hum",
    filterPresetClean: "Clean Speech",
    filterHighPassLabel: "High-Pass (Cut Rumble)",
    filterLowPassLabel: "Low-Pass (Cut Hiss)",
    filterVocalIsoLabel: "Vocal Range Isolation (300Hz–3.4kHz)",
    filterHumLabel: "AC Hum Notch Filter",
    filterHumOff: "Off",
    filterHum50: "50 Hz (Asia/EU)",
    filterHum60: "60 Hz (US)",
    filterVocalBandTag: "Vocal Band",
    uiLangLabel: "Interface Language",
    saveClose: "Save Settings",
    noApiKeyBadge: "Automatic · No API Key Needed",
    batchCompareBtn: "Compare Languages",
    batchTitle: "Batch Translation Preview",
    batchSubtitle: "Compare translations, timing fit, and voice auditioning across multiple target languages before rendering MP4",
    batchSelectLangs: "Target Languages to Compare (up to 5)",
    batchRunBtn: "Translate Selected",
    batchRunning: "Translating...",
    batchExtractBtn: "Extract SRT from Video",
    batchExtracting: "Extracting SRT...",
    batchPasteToggle: "Paste SRT",
    batchPastePlaceholder: "Paste .SRT subtitles or one dialogue line per row...",
    batchLoadPastedBtn: "Load Cues",
    batchSearchPlaceholder: "Filter cues or translations...",
    batchWarningsOnly: "Timing risks only",
    batchColSource: "Source Dialogue",
    batchFitOk: "Fit",
    batchFitTight: "Tight",
    batchFitOver: "Over",
    batchUseLanguage: "Use in Editor",
    batchRenderLanguage: "Render MP4",
    batchDownloadSrt: ".SRT",
    batchAuditionLine: "Audition voice",
    batchActiveTag: "Active",
    batchEmptyTitle: "No subtitle cues loaded yet",
    batchEmptyNoVideo: "Import a video or paste SRT lines below to compare multiple target languages side-by-side.",
    batchEmptyWithVideo: "Extract SRT dialogue from your imported video first, then preview translations across multiple languages before rendering.",
    batchNoMatches: "No cues match your current filter.",
    batchAppliedToast: "Applied translation to Subtitle Editor",
    batchSelectPrompt: "Click Translate Selected to preview side-by-side",
    batchClose: "Close",
  },
};
