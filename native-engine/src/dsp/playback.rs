//! Reproducción sincronizada de pista instrumental, voz guía y referencia `melody.json`
//! en el mismo reloj de muestras que el callback de audio, usando intercambio lock-free
//! sin asignaciones ni liberaciones dentro del hilo de tiempo real.

use std::path::Path;
use std::sync::atomic::{AtomicPtr, Ordering};

use serde::Deserialize;

use super::vocal_match::VocalMatchTargets;

#[derive(Debug, Clone, Copy)]
pub struct MelodyNote {
    pub start_sample: u64,
    pub end_sample: u64,
    pub midi_note: f32,
    pub confidence: f32,
}

pub struct SongAudioData {
    pub song_id: String,
    pub package_folder: String,
    pub sample_rate: u32,
    /// Intercalado estéreo L,R,L,R a la frecuencia del motor (48 kHz por defecto).
    pub instrumental_stereo: Vec<f32>,
    /// Intercalado estéreo opcional para voz guía (silenciada por defecto).
    pub guide_vocal_stereo: Option<Vec<f32>>,
    pub total_frames: u64,
    pub melody_notes: Vec<MelodyNote>,
    pub vocal_match_targets: VocalMatchTargets,
    pub key_semitone: i32,
    pub is_major: bool,
}

impl SongAudioData {
    /// Busca la nota melódica activa en `sample_pos` mediante búsqueda binaria O(log N) sin asignaciones.
    #[inline]
    pub fn find_melody_at(&self, sample_pos: u64) -> Option<(f32, f32)> {
        let notes = &self.melody_notes;
        if notes.is_empty() {
            return None;
        }
        let idx = notes.partition_point(|n| n.end_sample <= sample_pos);
        if idx < notes.len() {
            let n = &notes[idx];
            if sample_pos >= n.start_sample && sample_pos <= n.end_sample {
                return Some((n.midi_note, n.confidence));
            }
        }
        None
    }
}

/// Buzón lock-free de un solo productor (hilo HTTP/carga) y un solo consumidor (callback RT).
/// El callback NUNCA ejecuta `drop`: devuelve el puntero antiguo a `retire_ptr` para que el hilo
/// de control libere la memoria de forma segura fuera del hilo de audio.
pub struct LockFreeSongMailbox {
    pending: AtomicPtr<SongAudioData>,
    retire: AtomicPtr<SongAudioData>,
}

impl LockFreeSongMailbox {
    pub const fn new() -> Self {
        Self {
            pending: AtomicPtr::new(std::ptr::null_mut()),
            retire: AtomicPtr::new(std::ptr::null_mut()),
        }
    }

    /// Llamado SOLO desde el hilo de control (fuera del callback RT).
    pub fn publish_song(&self, data: Box<SongAudioData>) {
        self.reclaim_retired();
        let raw = Box::into_raw(data);
        let prev_unconsumed = self.pending.swap(raw, Ordering::AcqRel);
        if !prev_unconsumed.is_null() {
            unsafe {
                drop(Box::from_raw(prev_unconsumed));
            }
        }
    }

    /// Libera cualquier canción retirada por el callback RT (llamar desde hilo de control).
    pub fn reclaim_retired(&self) {
        let old = self.retire.swap(std::ptr::null_mut(), Ordering::AcqRel);
        if !old.is_null() {
            unsafe {
                drop(Box::from_raw(old));
            }
        }
    }

    /// Llamado SOLO desde el callback RT: 0 asignaciones, 0 bloqueos, 0 deallocs.
    #[inline]
    pub fn take_pending_rt(
        &self,
        current_slot: &mut *mut SongAudioData,
    ) -> bool {
        let next = self.pending.swap(std::ptr::null_mut(), Ordering::AcqRel);
        if next.is_null() {
            return false;
        }
        let prev = *current_slot;
        *current_slot = next;
        if !prev.is_null() {
            // Entregar el buffer anterior al hilo de control para su liberación fuera de RT.
            let _ = self.retire.swap(prev, Ordering::Release);
        }
        true
    }
}

impl Drop for LockFreeSongMailbox {
    fn drop(&mut self) {
        self.reclaim_retired();
        let pending = self.pending.swap(std::ptr::null_mut(), Ordering::AcqRel);
        if !pending.is_null() {
            unsafe {
                drop(Box::from_raw(pending));
            }
        }
    }
}

// --- Cargadores fuera de tiempo real (.rockvox local en corpus/procesados/) ---

#[derive(Deserialize)]
struct RawMelodyFile {
    notes: Option<Vec<RawMelodyNote>>,
}

#[derive(Deserialize)]
struct RawMelodyNote {
    #[serde(alias = "startSec", alias = "start_sec", alias = "start")]
    start_sec: Option<f64>,
    #[serde(alias = "endSec", alias = "end_sec", alias = "end")]
    end_sec: Option<f64>,
    #[serde(alias = "midiNote", alias = "midi_note", alias = "midi")]
    midi: Option<f32>,
    confidence: Option<f32>,
}

#[derive(Deserialize)]
struct RawVocalMatchFile {
    #[serde(alias = "dspTargets", alias = "dsp_targets")]
    dsp_targets: Option<RawVocalMatchTargets>,
}

#[derive(Deserialize)]
struct RawVocalMatchTargets {
    #[serde(alias = "highPassHz", alias = "high_pass_hz")]
    high_pass_hz: Option<f32>,
    #[serde(alias = "warmthGainDb", alias = "warmth_gain_db")]
    warmth_gain_db: Option<f32>,
    #[serde(alias = "lowMidGainDb", alias = "low_mid_gain_db")]
    low_mid_gain_db: Option<f32>,
    #[serde(alias = "presenceGainDb", alias = "presence_gain_db")]
    presence_gain_db: Option<f32>,
    #[serde(alias = "airGainDb", alias = "air_gain_db")]
    air_gain_db: Option<f32>,
    #[serde(alias = "deEsserMaxCutDb", alias = "de_esser_max_cut_db")]
    de_esser_max_cut_db: Option<f32>,
    #[serde(alias = "compressorThresholdDb", alias = "compressor_threshold_db")]
    compressor_threshold_db: Option<f32>,
    #[serde(alias = "compressorRatio", alias = "compressor_ratio")]
    compressor_ratio: Option<f32>,
    #[serde(alias = "saturationDrive", alias = "saturation_drive")]
    saturation_drive: Option<f32>,
    #[serde(alias = "reverbWet", alias = "reverb_wet")]
    reverb_wet: Option<f32>,
    #[serde(alias = "reverbDecaySec", alias = "reverb_decay_sec")]
    reverb_decay_sec: Option<f32>,
}

#[derive(Deserialize)]
struct RawManifest {
    #[serde(alias = "songId", alias = "song_id")]
    song_id: Option<String>,
    metadata: Option<RawMeta>,
}

#[derive(Deserialize)]
struct RawMeta {
    key: Option<String>,
}

fn parse_key_string(raw: &str) -> (i32, bool) {
    let s = raw.trim();
    let is_minor = s.to_lowercase().contains("min") || s.ends_with('m');
    let root_part = s.split_whitespace().next().unwrap_or("E");
    let root_clean = root_part.trim_end_matches('m');
    let semitone = match root_clean {
        "C" => 0,
        "C#" | "Db" => 1,
        "D" => 2,
        "D#" | "Eb" => 3,
        "E" => 4,
        "F" => 5,
        "F#" | "Gb" => 6,
        "G" => 7,
        "G#" | "Ab" => 8,
        "A" => 9,
        "A#" | "Bb" => 10,
        "B" => 11,
        _ => 4,
    };
    (semitone, !is_minor)
}

fn decode_wav_stereo_resampled(path: &Path, target_sr: u32) -> Result<Vec<f32>, String> {
    let mut reader = hound::WavReader::open(path)
        .map_err(|e| format!("No se pudo abrir WAV {:?}: {e}", path))?;
    let spec = reader.spec();
    let ch = spec.channels.max(1) as usize;
    let src_sr = spec.sample_rate;

    let raw_samples: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => reader
            .samples::<f32>()
            .map(|s| s.unwrap_or(0.0))
            .collect(),
        hound::SampleFormat::Int => {
            let max_val = (1i64 << (spec.bits_per_sample.saturating_sub(1))) as f32;
            reader
                .samples::<i32>()
                .map(|s| s.unwrap_or(0) as f32 / max_val)
                .collect()
        }
    };

    let src_frames = raw_samples.len() / ch;
    let mut stereo = Vec::with_capacity(src_frames * 2);
    for f in 0..src_frames {
        let l = raw_samples[f * ch];
        let r = if ch >= 2 { raw_samples[f * ch + 1] } else { l };
        stereo.push(l);
        stereo.push(r);
    }

    if src_sr == target_sr || src_frames < 2 {
        return Ok(stereo);
    }

    // Remuestreo lineal de alta calidad para adaptar 44.1 kHz -> 48 kHz fuera del hilo de audio
    let ratio = src_sr as f64 / target_sr as f64;
    let dst_frames = ((src_frames as f64) / ratio).floor() as usize;
    let mut out = Vec::with_capacity(dst_frames * 2);
    for i in 0..dst_frames {
        let pos = i as f64 * ratio;
        let idx = (pos as usize).min(src_frames - 2);
        let frac = (pos - idx as f64) as f32;
        let l0 = stereo[idx * 2];
        let r0 = stereo[idx * 2 + 1];
        let l1 = stereo[(idx + 1) * 2];
        let r1 = stereo[(idx + 1) * 2 + 1];
        out.push(l0 + (l1 - l0) * frac);
        out.push(r0 + (r1 - r0) * frac);
    }
    Ok(out)
}

/// Carga un paquete `.rockvox` desde `corpus_dir/<package_folder>` completamente fuera del hilo RT.
pub fn load_rockvox_package_offline(
    corpus_dir: &Path,
    package_folder: &str,
    target_sr: u32,
) -> Result<Box<SongAudioData>, String> {
    if package_folder.is_empty()
        || package_folder.contains("..")
        || package_folder.contains('/')
        || package_folder.contains('\\')
    {
        return Err("Nombre de carpeta .rockvox inválido".into());
    }

    let pkg_dir = corpus_dir.join(package_folder);
    if !pkg_dir.is_dir() {
        return Err(format!("Paquete no encontrado: {}", package_folder));
    }

    let inst_path = [
        pkg_dir.join("stems").join("instrumental.wav"),
        pkg_dir.join("audio").join("instrumental.wav"),
        pkg_dir.join("instrumental.wav"),
    ]
    .into_iter()
    .find(|p| p.is_file())
    .ok_or_else(|| "Falta stems/instrumental.wav en el paquete".to_string())?;
    let instrumental_stereo = decode_wav_stereo_resampled(&inst_path, target_sr)?;
    let total_frames = (instrumental_stereo.len() / 2) as u64;

    let vocals_path = [
        pkg_dir.join("stems").join("vocals.wav"),
        pkg_dir.join("audio").join("vocals.wav"),
        pkg_dir.join("vocals.wav"),
    ]
    .into_iter()
    .find(|p| p.is_file());
    let guide_vocal_stereo = vocals_path
        .as_ref()
        .and_then(|p| decode_wav_stereo_resampled(p, target_sr).ok());

    // Cargar melody.json
    let mut melody_notes = Vec::new();
    let melody_path = pkg_dir.join("melody.json");
    if let Ok(text) = std::fs::read_to_string(&melody_path) {
        if let Ok(raw) = serde_json::from_str::<RawMelodyFile>(&text) {
            if let Some(notes) = raw.notes {
                for n in notes {
                    if let (Some(s), Some(e), Some(m)) = (n.start_sec, n.end_sec, n.midi) {
                        if e > s && m.is_finite() {
                            melody_notes.push(MelodyNote {
                                start_sample: (s.max(0.0) * target_sr as f64) as u64,
                                end_sample: (e.max(0.0) * target_sr as f64) as u64,
                                midi_note: m,
                                confidence: n.confidence.unwrap_or(0.85),
                            });
                        }
                    }
                }
            }
        }
    }
    melody_notes.sort_by_key(|n| n.start_sample);

    // Cargar vocal_match.json si existe
    let mut vocal_match_targets = VocalMatchTargets::default();
    let vm_path = pkg_dir.join("vocal_match.json");
    if let Ok(text) = std::fs::read_to_string(&vm_path) {
        if let Ok(raw) = serde_json::from_str::<RawVocalMatchFile>(&text) {
            if let Some(t) = raw.dsp_targets {
                if let Some(v) = t.high_pass_hz {
                    vocal_match_targets.high_pass_hz = v;
                }
                if let Some(v) = t.warmth_gain_db {
                    vocal_match_targets.warmth_gain_db = v;
                }
                if let Some(v) = t.low_mid_gain_db {
                    vocal_match_targets.low_mid_gain_db = v;
                }
                if let Some(v) = t.presence_gain_db {
                    vocal_match_targets.presence_gain_db = v;
                }
                if let Some(v) = t.air_gain_db {
                    vocal_match_targets.air_gain_db = v;
                }
                if let Some(v) = t.de_esser_max_cut_db {
                    vocal_match_targets.de_esser_max_cut_db = v;
                }
                if let Some(v) = t.compressor_threshold_db {
                    vocal_match_targets.compressor_threshold_db = v;
                }
                if let Some(v) = t.compressor_ratio {
                    vocal_match_targets.compressor_ratio = v;
                }
                if let Some(v) = t.saturation_drive {
                    vocal_match_targets.saturation_drive = v;
                }
                if let Some(v) = t.reverb_wet {
                    vocal_match_targets.reverb_wet = v;
                }
                if let Some(v) = t.reverb_decay_sec {
                    vocal_match_targets.reverb_decay_sec = v;
                }
            }
        }
    }

    // Cargar manifest.json para songId y tonalidad
    let mut song_id = package_folder.to_string();
    let mut key_semitone = 4;
    let mut is_major = false;
    let manifest_path = pkg_dir.join("manifest.json");
    if let Ok(text) = std::fs::read_to_string(&manifest_path) {
        if let Ok(m) = serde_json::from_str::<RawManifest>(&text) {
            if let Some(id) = m.song_id {
                song_id = id;
            }
            if let Some(meta) = m.metadata {
                if let Some(k) = meta.key {
                    let (semi, maj) = parse_key_string(&k);
                    key_semitone = semi;
                    is_major = maj;
                }
            }
        }
    }

    Ok(Box::new(SongAudioData {
        song_id,
        package_folder: package_folder.to_string(),
        sample_rate: target_sr,
        instrumental_stereo,
        guide_vocal_stereo,
        total_frames,
        melody_notes,
        vocal_match_targets,
        key_semitone,
        is_major,
    }))
}
