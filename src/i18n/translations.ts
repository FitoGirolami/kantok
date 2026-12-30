export type KantokLocale = 'es' | 'en' | 'pt';

export interface KantokTranslations {
  tagline: string;
  descriptor: string;
  alphaBadge: string;
  openSong: string;
  play: string;
  pause: string;
  restart: string;
  enableMic: string;
  disableMic: string;
  musicVolume: string;
  voiceVolume: string;
  fullscreen: string;
  exitFullscreen: string;
  labMode: string;
  backToKantok: string;
  voicePresetLabel: string;
  presetSmartVoice: string;
  presetNatural: string;
  presetStudio: string;
  presetLive: string;
  presetIntense: string;
  guideVocal: string;
  guideOn: string;
  guideOff: string;
  step1: string;
  step2: string;
  step3: string;
  welcomeSubtitle: string;
  tryDemoSong: string;
  privacyNote: string;
  bluetoothHint: string;
  feedbackMutedWarning: string;
  micConsentHint: string;
  readyToSing: string;
  pressPlayHint: string;
  mp3DirectModeTitle: string;
  mp3DirectModeDesc: string;
  songModalTitle: string;
  songModalClose: string;
  statusReady: string;
  statusPendingMp3: string;
  statusProcessedPkg: string;
  optionRockvoxTitle: string;
  optionRockvoxDesc: string;
  optionRockvoxBtn: string;
  optionDemoTitle: string;
  optionDemoDesc: string;
  optionDemoBtn: string;
  optionMp3Title: string;
  optionMp3Desc: string;
  optionMp3Btn: string;
  optionLocalPilotTitle: string;
  optionLocalPilotDesc: string;
  optionLocalPilotBtn: string;
  prepIdle: string;
  prepReadingManifest: string;
  prepDecodingAudio: string;
  prepAnalyzingVocal: string;
  prepDone: string;
  localLibraryTitle: string;
  localLibrarySingBtn: string;
  localLibraryRefresh: string;
  localLibraryProcessing: string;
  localLibraryReadyCount: string;
  selectorTitle: string;
  selectorSearchPlaceholder: string;
  selectorAddSongs: string;
  selectorTryDemo: string;
  selectorPreparedFolder: string;
  selectorPreparing: string;
  selectorPending: string;
  selectorError: string;
  selectorEmptyPublic: string;
  selectorNoMatches: string;
  selectorPlaySong: string;
  selectorAddedToQueue: string;
  selectorPublicAudioNote: string;
  libraryTitle: string;
  backToLibrary: string;
  returnToKaraoke: string;
  demoCardTitle: string;
  demoCardArtist: string;
  settingsTitle: string;
  languageLabel: string;
  advancedSettings: string;
  openTechLab: string;
  addAudioFilesOption: string;
  addPreparedFolderOption: string;
  localEngineTitle: string;
  localEngineConnected: string;
  localEnginePairingNeeded: string;
  localEngineNotDetected: string;
  localEngineCodePlaceholder: string;
  localEngineConnectBtn: string;
  localEngineDisconnectBtn: string;
  localEngineHint: string;
  openRemoteMonitor: string;
  audioEngineLabel: string;
  audioEngineWeb: string;
  audioEngineNative: string;
  audioEngineFallbackNotice: string;
  myVoiceBtn: string;
  songKeyLabel: string;
  suggestedKeyBtn: string;
}

export const TRANSLATIONS: Record<KantokLocale, KantokTranslations> = {
  es: {
    tagline: 'Any song. Your voice.',
    descriptor: 'Intelligent Music & Vocal Studio',
    alphaBadge: 'Alpha',
    openSong: 'Abrir canción',
    play: 'Reproducir',
    pause: 'Pausar',
    restart: 'Reiniciar',
    enableMic: 'Activar micrófono',
    disableMic: 'Desactivar micrófono',
    musicVolume: 'Música',
    voiceVolume: 'Voz',
    fullscreen: 'Pantalla completa',
    exitFullscreen: 'Salir de pantalla completa',
    labMode: 'Lab',
    backToKantok: 'Volver a KANTOK',
    voicePresetLabel: 'Voz',
    presetSmartVoice: 'Smart Voice',
    presetNatural: 'Natural',
    presetStudio: 'Studio',
    presetLive: 'Live',
    presetIntense: 'Intensa',
    guideVocal: 'Voz guía',
    guideOn: 'Activa',
    guideOff: 'Silenciada',
    step1: '1. Elegir canción',
    step2: '2. Preparar canción',
    step3: '3. Cantar',
    welcomeSubtitle:
      'Elige un paquete compatible o prueba la canción demo, activa tu micrófono y canta con asistencia vocal en tiempo real en tu navegador.',
    tryDemoSong: 'Probar canción demo libre',
    privacyNote:
      'Procesamiento 100% local en tu navegador · Sin cuentas · Sin subir tu voz ni tus archivos.',
    bluetoothHint:
      'Consejo: los auriculares cableados ofrecen menor latencia que Bluetooth al cantar en vivo.',
    feedbackMutedWarning:
      'Protección anti-acople adaptativa activa: se atenuó temporalmente la frecuencia conflictiva y se recuperará automáticamente.',
    micConsentHint:
      'Al activar el micrófono se habilita el procesamiento vocal automático local con protección anti-acople.',
    readyToSing: 'Lista para cantar',
    pressPlayHint: 'Pulsa Reproducir y activa tu micrófono para cantar',
    mp3DirectModeTitle: 'Archivo MP3 local cargado en modo directo',
    mp3DirectModeDesc:
      'Esta pista no incluye separación vocal ni letra sincronizada todavía. Puedes cantarla sobre el audio original o procesarla localmente con KANTOK Music Engine para generar un paquete .rockvox completo.',
    songModalTitle: 'Elegir canción',
    songModalClose: 'Cerrar',
    statusReady: 'Lista para cantar',
    statusPendingMp3: 'MP3 pendiente de procesamiento',
    statusProcessedPkg: 'Paquete previamente procesado',
    optionRockvoxTitle: 'Importar paquete .rockvox local',
    optionRockvoxDesc:
      'Abre una carpeta *.rockvox procesada localmente con instrumental, voz guía, letra sincronizada y melodía.',
    optionRockvoxBtn: 'Seleccionar carpeta .rockvox',
    optionDemoTitle: 'Canción demo original (libre de derechos)',
    optionDemoDesc:
      'Base instrumental original con letra sincronizada y melodía lista para probar KANTOK al instante.',
    optionDemoBtn: 'Cargar demo',
    optionMp3Title: 'Cargar archivo de audio local (MP3 / WAV)',
    optionMp3Desc:
      'La web pública no ejecuta separación automática de MP3 en servidores. El archivo se reproduce localmente sin subirlo; para karaoke completo, procésalo primero con el motor Python local.',
    optionMp3Btn: 'Abrir archivo local',
    optionLocalPilotTitle: 'Paquete piloto local (entorno de desarrollo)',
    optionLocalPilotDesc:
      'Carga el paquete procesado desde corpus/procesados/ en este equipo local.',
    optionLocalPilotBtn: 'Cargar piloto local',
    prepIdle: 'Selecciona una fuente para preparar tu sesión.',
    prepReadingManifest: 'Verificando archivos y metadatos locales…',
    prepDecodingAudio: 'Preparando pista instrumental y perfil vocal…',
    prepAnalyzingVocal: 'Ajustando asistencia vocal automática…',
    prepDone: 'Canción lista para cantar.',
    localLibraryTitle: 'Biblioteca local KANTOK',
    localLibrarySingBtn: 'Cantar',
    localLibraryRefresh: 'Actualizar lista',
    localLibraryProcessing: 'Procesando en segundo plano:',
    localLibraryReadyCount: 'canciones listas',
    selectorTitle: 'Canciones',
    selectorSearchPlaceholder: 'Buscar por título o artista',
    selectorAddSongs: 'Agregar canciones',
    selectorTryDemo: 'Probar demo',
    selectorPreparedFolder: 'Carpeta preparada',
    selectorPreparing: 'Preparando…',
    selectorPending: 'En preparación',
    selectorError: 'No disponible',
    selectorEmptyPublic: 'Agrega una canción o prueba la demo para empezar a cantar.',
    selectorNoMatches: 'Sin resultados para esa búsqueda.',
    selectorPlaySong: 'Reproducir canción',
    selectorAddedToQueue: 'Agregadas a la cola local de preparación.',
    selectorPublicAudioNote:
      'Audio cargado localmente. Para separar voz y sincronizar letra se requiere preparación previa en KANTOK local.',
    libraryTitle: 'Biblioteca',
    backToLibrary: 'Biblioteca',
    returnToKaraoke: 'Volver al karaoke',
    demoCardTitle: 'Ensayo Rioplatense (Demo)',
    demoCardArtist: 'KANTOK Studio · CC0',
    settingsTitle: 'Configuración',
    languageLabel: 'Idioma',
    advancedSettings: 'Configuración avanzada',
    openTechLab: 'Abrir laboratorio técnico (Lab)',
    addAudioFilesOption: 'Archivos de audio (MP3, WAV, FLAC)',
    addPreparedFolderOption: 'Carpeta preparada',
    localEngineTitle: 'KANTOK Local Engine',
    localEngineConnected: 'Conectado en este equipo',
    localEnginePairingNeeded: 'Motor local detectado · Vincular biblioteca privada',
    localEngineNotDetected: 'No detectado en 127.0.0.1:47891',
    localEngineCodePlaceholder: 'Código de 6 dígitos o token',
    localEngineConnectBtn: 'Vincular',
    localEngineDisconnectBtn: 'Desvincular',
    localEngineHint: 'Inicia run_local_engine.py en tu equipo para acceder a tu biblioteca privada.',
    openRemoteMonitor: 'Monitor remoto inalámbrico (Experimental)',
    audioEngineLabel: 'Motor de audio',
    audioEngineWeb: 'Web',
    audioEngineNative: 'Native',
    audioEngineFallbackNotice: 'Motor nativo desconectado: cambiando con seguridad al motor Web.',
    myVoiceBtn: 'Mi voz',
    songKeyLabel: 'Tono',
    suggestedKeyBtn: 'Sugerido',
  },
  en: {
    tagline: 'Any song. Your voice.',
    descriptor: 'Intelligent Music & Vocal Studio',
    alphaBadge: 'Alpha',
    openSong: 'Open song',
    play: 'Play',
    pause: 'Pause',
    restart: 'Restart',
    enableMic: 'Enable microphone',
    disableMic: 'Disable microphone',
    musicVolume: 'Music',
    voiceVolume: 'Voice',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    labMode: 'Lab',
    backToKantok: 'Back to KANTOK',
    voicePresetLabel: 'Voice',
    presetSmartVoice: 'Smart Voice',
    presetNatural: 'Natural',
    presetStudio: 'Studio',
    presetLive: 'Live',
    presetIntense: 'Intense',
    guideVocal: 'Guide vocal',
    guideOn: 'On',
    guideOff: 'Muted',
    step1: '1. Choose song',
    step2: '2. Prepare song',
    step3: '3. Sing',
    welcomeSubtitle:
      'Import a processed song package or try the built-in demo, turn on your microphone, and sing with real-time vocal assistance right in your browser.',
    tryDemoSong: 'Try royalty-free demo song',
    privacyNote:
      '100% local in-browser audio processing · No accounts · Your voice and files never leave your device.',
    bluetoothHint:
      'Tip: wired headphones provide lower latency than Bluetooth while singing live.',
    feedbackMutedWarning:
      'Adaptive feedback protection active: problematic frequency attenuated temporarily and will auto-recover.',
    micConsentHint:
      'Enabling the microphone automatically activates local vocal assistance with acoustic feedback protection.',
    readyToSing: 'Ready to sing',
    pressPlayHint: 'Press Play and enable your microphone to start singing',
    mp3DirectModeTitle: 'Local MP3 loaded in direct playback mode',
    mp3DirectModeDesc:
      'This file does not include stem separation or synced lyrics yet. You can sing along directly or process it locally with the KANTOK Python Music Engine to build a full .rockvox package.',
    songModalTitle: 'Choose song',
    songModalClose: 'Close',
    statusReady: 'Ready to sing',
    statusPendingMp3: 'MP3 pending processing',
    statusProcessedPkg: 'Pre-processed package',
    optionRockvoxTitle: 'Import local .rockvox package',
    optionRockvoxDesc:
      'Open a locally processed *.rockvox folder with instrumental, guide vocal, synced lyrics, and melody.',
    optionRockvoxBtn: 'Select .rockvox folder',
    optionDemoTitle: 'Original demo song (royalty-free)',
    optionDemoDesc:
      'Original backing track with synced lyrics and reference melody ready to test KANTOK immediately.',
    optionDemoBtn: 'Load demo',
    optionMp3Title: 'Open local audio file (MP3 / WAV)',
    optionMp3Desc:
      'The static web app cannot run server-side MP3 stem separation. Your file stays 100% local; for full karaoke separation, process it with the local Python engine first.',
    optionMp3Btn: 'Open local audio',
    optionLocalPilotTitle: 'Local pilot package (dev environment)',
    optionLocalPilotDesc: 'Loads the locally processed package from corpus/procesados/.',
    optionLocalPilotBtn: 'Load local pilot',
    prepIdle: 'Select a song source to prepare your session.',
    prepReadingManifest: 'Verifying local files and metadata…',
    prepDecodingAudio: 'Preparing instrumental track and vocal profile…',
    prepAnalyzingVocal: 'Configuring automatic vocal assistance…',
    prepDone: 'Song ready to sing.',
    localLibraryTitle: 'Local KANTOK library',
    localLibrarySingBtn: 'Sing',
    localLibraryRefresh: 'Refresh list',
    localLibraryProcessing: 'Processing in background:',
    localLibraryReadyCount: 'songs ready',
    selectorTitle: 'Songs',
    selectorSearchPlaceholder: 'Search by title or artist',
    selectorAddSongs: 'Add songs',
    selectorTryDemo: 'Try demo',
    selectorPreparedFolder: 'Prepared folder',
    selectorPreparing: 'Preparing…',
    selectorPending: 'In queue',
    selectorError: 'Unavailable',
    selectorEmptyPublic: 'Add a song or try the demo to start singing.',
    selectorNoMatches: 'No matching songs found.',
    selectorPlaySong: 'Play song',
    selectorAddedToQueue: 'Added to the local preparation queue.',
    selectorPublicAudioNote:
      'Audio loaded locally. Vocal separation and synced lyrics require prior preparation with local KANTOK.',
    libraryTitle: 'Library',
    backToLibrary: 'Library',
    returnToKaraoke: 'Back to karaoke',
    demoCardTitle: 'Rioplatense Session (Demo)',
    demoCardArtist: 'KANTOK Studio · CC0',
    settingsTitle: 'Settings',
    languageLabel: 'Language',
    advancedSettings: 'Advanced settings',
    openTechLab: 'Open technical lab (Lab)',
    addAudioFilesOption: 'Audio files (MP3, WAV, FLAC)',
    addPreparedFolderOption: 'Prepared folder',
    localEngineTitle: 'KANTOK Local Engine',
    localEngineConnected: 'Connected on this device',
    localEnginePairingNeeded: 'Local engine detected · Link private library',
    localEngineNotDetected: 'Not detected on 127.0.0.1:47891',
    localEngineCodePlaceholder: '6-digit code or token',
    localEngineConnectBtn: 'Link',
    localEngineDisconnectBtn: 'Unlink',
    localEngineHint: 'Run run_local_engine.py locally to connect your private library.',
    openRemoteMonitor: 'Wireless remote monitor (Experimental)',
    audioEngineLabel: 'Audio engine',
    audioEngineWeb: 'Web',
    audioEngineNative: 'Native',
    audioEngineFallbackNotice: 'Native engine disconnected: safely switched back to Web engine.',
    myVoiceBtn: 'My voice',
    songKeyLabel: 'Key',
    suggestedKeyBtn: 'Suggested',
  },
  pt: {
    tagline: 'Any song. Your voice.',
    descriptor: 'Intelligent Music & Vocal Studio',
    alphaBadge: 'Alpha',
    openSong: 'Abrir música',
    play: 'Reproduzir',
    pause: 'Pausar',
    restart: 'Reiniciar',
    enableMic: 'Ativar microfone',
    disableMic: 'Desativar microfone',
    musicVolume: 'Música',
    voiceVolume: 'Voz',
    fullscreen: 'Tela cheia',
    exitFullscreen: 'Sair da tela cheia',
    labMode: 'Lab',
    backToKantok: 'Voltar para KANTOK',
    voicePresetLabel: 'Voz',
    presetSmartVoice: 'Smart Voice',
    presetNatural: 'Natural',
    presetStudio: 'Studio',
    presetLive: 'Live',
    presetIntense: 'Intensa',
    guideVocal: 'Voz guia',
    guideOn: 'Ativa',
    guideOff: 'Silenciada',
    step1: '1. Escolher música',
    step2: '2. Preparar música',
    step3: '3. Cantar',
    welcomeSubtitle:
      'Importe um pacote compatível ou experimente a música demo, ative o microfone e cante com assistência vocal em tempo real no navegador.',
    tryDemoSong: 'Testar música demo livre',
    privacyNote:
      'Processamento 100% local no navegador · Sem contas · Sua voz e seus arquivos nunca são enviados.',
    bluetoothHint:
      'Dica: fones com fio oferecem menor latência que Bluetooth ao cantar ao vivo.',
    feedbackMutedWarning:
      'Proteção adaptativa contra microfonia ativa: a frequência crítica foi atenuada temporariamente com recuperação automática.',
    micConsentHint:
      'Ao ativar o microfone, o processamento vocal automático local é ligado com proteção contra microfonia.',
    readyToSing: 'Pronta para cantar',
    pressPlayHint: 'Pressione Reproduzir e ative o microfone para cantar',
    mp3DirectModeTitle: 'Arquivo MP3 local carregado em modo direto',
    mp3DirectModeDesc:
      'Este arquivo ainda não possui separação vocal nem letra sincronizada. Você pode cantar sobre o áudio ou processá-lo localmente com o KANTOK Music Engine para gerar um pacote .rockvox completo.',
    songModalTitle: 'Escolher música',
    songModalClose: 'Fechar',
    statusReady: 'Pronta para cantar',
    statusPendingMp3: 'MP3 pendente de processamento',
    statusProcessedPkg: 'Pacote já processado',
    optionRockvoxTitle: 'Importar pacote .rockvox local',
    optionRockvoxDesc:
      'Abra uma pasta *.rockvox processada localmente com instrumental, voz guia, letra sincronizada e melodia.',
    optionRockvoxBtn: 'Selecionar pasta .rockvox',
    optionDemoTitle: 'Música demo original (livre de direitos)',
    optionDemoDesc:
      'Base instrumental original com letra sincronizada e melodia pronta para testar o KANTOK agora.',
    optionDemoBtn: 'Carregar demo',
    optionMp3Title: 'Abrir arquivo de áudio local (MP3 / WAV)',
    optionMp3Desc:
      'A versão web estática não executa separação de MP3 em servidores. O arquivo fica 100% local; para karaokê completo, processe primeiro no motor Python local.',
    optionMp3Btn: 'Abrir áudio local',
    optionLocalPilotTitle: 'Pacote piloto local (ambiente dev)',
    optionLocalPilotDesc: 'Carrega o pacote processado em corpus/procesados/.',
    optionLocalPilotBtn: 'Carregar piloto local',
    prepIdle: 'Selecione uma fonte para preparar sua sessão.',
    prepReadingManifest: 'Verificando arquivos e metadados locais…',
    prepDecodingAudio: 'Preparando pista instrumental e perfil vocal…',
    prepAnalyzingVocal: 'Ajustando assistência vocal automática…',
    prepDone: 'Música pronta para cantar.',
    localLibraryTitle: 'Biblioteca local KANTOK',
    localLibrarySingBtn: 'Cantar',
    localLibraryRefresh: 'Atualizar lista',
    localLibraryProcessing: 'Processando em segundo plano:',
    localLibraryReadyCount: 'músicas prontas',
    selectorTitle: 'Músicas',
    selectorSearchPlaceholder: 'Buscar por título ou artista',
    selectorAddSongs: 'Adicionar músicas',
    selectorTryDemo: 'Testar demo',
    selectorPreparedFolder: 'Pasta preparada',
    selectorPreparing: 'Preparando…',
    selectorPending: 'Na fila',
    selectorError: 'Indisponível',
    selectorEmptyPublic: 'Adicione uma música ou teste a demo para começar a cantar.',
    selectorNoMatches: 'Nenhuma música encontrada.',
    selectorPlaySong: 'Reproduzir música',
    selectorAddedToQueue: 'Adicionadas à fila local de preparação.',
    selectorPublicAudioNote:
      'Áudio carregado localmente. Separação vocal e letra sincronizada exigem preparação prévia no KANTOK local.',
    libraryTitle: 'Biblioteca',
    backToLibrary: 'Biblioteca',
    returnToKaraoke: 'Voltar ao karaokê',
    demoCardTitle: 'Ensaio Rioplatense (Demo)',
    demoCardArtist: 'KANTOK Studio · CC0',
    settingsTitle: 'Configurações',
    languageLabel: 'Idioma',
    advancedSettings: 'Configurações avançadas',
    openTechLab: 'Abrir laboratório técnico (Lab)',
    addAudioFilesOption: 'Arquivos de áudio (MP3, WAV, FLAC)',
    addPreparedFolderOption: 'Pasta preparada',
    localEngineTitle: 'KANTOK Local Engine',
    localEngineConnected: 'Conectado neste dispositivo',
    localEnginePairingNeeded: 'Motor local detectado · Vincular biblioteca privada',
    localEngineNotDetected: 'Não detectado em 127.0.0.1:47891',
    localEngineCodePlaceholder: 'Código de 6 dígitos ou token',
    localEngineConnectBtn: 'Vincular',
    localEngineDisconnectBtn: 'Desvincular',
    localEngineHint: 'Execute run_local_engine.py localmente para conectar sua biblioteca privada.',
    openRemoteMonitor: 'Monitor remoto sem fio (Experimental)',
    audioEngineLabel: 'Motor de áudio',
    audioEngineWeb: 'Web',
    audioEngineNative: 'Native',
    audioEngineFallbackNotice: 'Motor nativo desconectado: alternando com segurança para o motor Web.',
    myVoiceBtn: 'Minha voz',
    songKeyLabel: 'Tom',
    suggestedKeyBtn: 'Sugerido',
  },
};

export function detectBrowserLocale(navLang?: string): KantokLocale {
  const raw = (navLang ?? (typeof navigator !== 'undefined' ? navigator.language : 'es')).toLowerCase();
  if (raw.startsWith('pt')) return 'pt';
  if (raw.startsWith('en')) return 'en';
  return 'es';
}
