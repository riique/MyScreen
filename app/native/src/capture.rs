//! Captura do som do sistema pelo loopback por processo do WASAPI.
//!
//! Vem do `companion/src/main.rs`. O que mudou: não há WebSocket nem lista de
//! clientes; quem consome é um único `Sink` (a ponte com o JavaScript), e o que
//! fica de fora ou dentro da captura é dado por PID, não por nome fixo.
//!
//! - `Exclude`: o sistema inteiro menos as árvores dadas (o próprio MyScreen,
//!   para a voz da chamada não voltar como eco; opcionalmente o Discord).
//! - `Include`: só a árvore de um processo (o dono da janela compartilhada).

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::dsp::{downmix, render_packet, Agc, CHANNELS, FRAMES_PER_PACKET, SAMPLE_RATE};

struct ComGuard(bool);

impl ComGuard {
    fn enter() -> Self {
        Self(wasapi::initialize_mta().is_ok())
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            wasapi::deinitialize();
        }
    }
}

#[cfg(windows)]
struct HighResTimer(Option<windows_sys::Win32::Foundation::HANDLE>);

#[cfg(windows)]
impl HighResTimer {
    fn new() -> Self {
        use windows_sys::Win32::System::Threading::{
            CreateWaitableTimerExW, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS,
        };
        let handle = unsafe {
            CreateWaitableTimerExW(
                std::ptr::null(),
                std::ptr::null(),
                CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                TIMER_ALL_ACCESS,
            )
        };
        Self((!handle.is_null()).then_some(handle))
    }

    fn sleep(&self, dur: Duration) {
        if dur.is_zero() {
            return;
        }
        if let Some(handle) = self.0 {
            use windows_sys::Win32::System::Threading::{SetWaitableTimer, WaitForSingleObject};
            let hns = -((dur.as_nanos() / 100).max(1).min(i64::MAX as u128) as i64);
            let ok = unsafe { SetWaitableTimer(handle, &hns, 0, None, std::ptr::null(), 0) };
            if ok != 0 {
                unsafe { WaitForSingleObject(handle, u32::MAX) };
                return;
            }
        }
        thread::sleep(dur);
    }
}

#[cfg(windows)]
impl Drop for HighResTimer {
    fn drop(&mut self) {
        if let Some(handle) = self.0.take() {
            unsafe { windows_sys::Win32::Foundation::CloseHandle(handle) };
        }
    }
}

#[cfg(not(windows))]
struct HighResTimer;

#[cfg(not(windows))]
impl HighResTimer {
    fn new() -> Self {
        Self
    }

    fn sleep(&self, dur: Duration) {
        if !dur.is_zero() {
            thread::sleep(dur);
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Mode {
    Exclude,
    Include,
}

#[derive(Clone, Debug)]
pub struct Config {
    pub mode: Mode,
    pub pids: Vec<u32>,
    /// Executáveis cujas árvores também ficam de fora (só em `Exclude`).
    pub exclude_names: Vec<String>,
}

/// Para onde vão os pacotes de 10 ms (s16le, estéreo, 48 kHz).
pub trait Sink: Send + Sync {
    fn packet(&self, bytes: Vec<u8>);
    fn error(&self, message: String);
}

pub struct Shared {
    pub config: Mutex<Config>,
    /// Ganho manual depois da normalização, em bits de f32 (1.0 = 100%).
    pub gain: AtomicU32,
    pub normalize: AtomicBool,
    pub agc: Mutex<Agc>,
    /// Ganho atual da normalização, em dB (bits de f32).
    pub agc_db: AtomicU32,
    /// Muda quando a configuração muda; a captura reinicia.
    pub generation: AtomicU64,
    /// Pico recente, em bits de f32, com decaimento.
    pub level: AtomicU32,
    pub running: AtomicBool,
    pub sink: Mutex<Option<Box<dyn Sink>>>,
}

impl Shared {
    pub fn new(config: Config, normalize: bool, gain: f32, sink: Box<dyn Sink>) -> Self {
        Self {
            config: Mutex::new(config),
            gain: AtomicU32::new(gain.to_bits()),
            normalize: AtomicBool::new(normalize),
            agc: Mutex::new(Agc::new()),
            agc_db: AtomicU32::new(0f32.to_bits()),
            generation: AtomicU64::new(0),
            level: AtomicU32::new(0),
            running: AtomicBool::new(true),
            sink: Mutex::new(Some(sink)),
        }
    }

    pub fn clear_sink(&self) {
        let old = self.sink.lock().unwrap().take();
        drop(old);
    }

    fn report_error(&self, message: String) {
        if let Some(sink) = self.sink.lock().unwrap().as_ref() {
            sink.error(message);
        }
    }

    fn keep_going(&self, generation: u64) -> bool {
        self.running.load(Ordering::SeqCst) && self.generation.load(Ordering::SeqCst) == generation
    }

    fn emit(&self, samples: &mut [f32], peak_acc: &mut f32) {
        let gain = f32::from_bits(self.gain.load(Ordering::Relaxed));
        let (bytes, peak) = if self.normalize.load(Ordering::Relaxed) {
            let mut agc = self.agc.lock().unwrap();
            let r = render_packet(samples, Some(&mut agc), gain);
            self.agc_db.store(agc.gain_db.to_bits(), Ordering::Relaxed);
            r
        } else {
            render_packet(samples, None, gain)
        };
        *peak_acc = peak_acc.max(peak);
        if let Some(sink) = self.sink.lock().unwrap().as_ref() {
            sink.packet(bytes);
        }
    }

    fn update_level(&self, peak: f32) {
        let prev = f32::from_bits(self.level.load(Ordering::Relaxed));
        self.level.store(peak.max(prev * 0.85).to_bits(), Ordering::Relaxed);
    }
}

// ---------------------------------------------------------------- processos

fn process_table() -> sysinfo::System {
    use sysinfo::{ProcessRefreshKind, RefreshKind, System};
    System::new_with_specifics(RefreshKind::nothing().with_processes(ProcessRefreshKind::nothing()))
}

fn exe_name(sys: &sysinfo::System, pid: sysinfo::Pid) -> Option<String> {
    sys.process(pid).map(|p| p.name().to_string_lossy().to_lowercase())
}

/// Sobe a árvore enquanto o pai tem o mesmo executável: navegadores e o Discord
/// tocam som num processo filho, mas o loopback por processo pega a árvore
/// inteira a partir da raiz.
pub fn root_pid(sys: &sysinfo::System, pid: u32) -> u32 {
    const MAX_HOPS: usize = 64;
    let mut cur = sysinfo::Pid::from_u32(pid);
    let name = exe_name(sys, cur);
    if name.is_none() {
        return pid;
    }
    let mut visited = [0u32; MAX_HOPS];
    let mut count = 0usize;
    while let Some(parent) = sys.process(cur).and_then(|p| p.parent()) {
        let parent_id = parent.as_u32();
        if count >= MAX_HOPS || parent == cur || visited[..count].contains(&parent_id) {
            break;
        }
        if exe_name(sys, parent) != name {
            break;
        }
        visited[count] = cur.as_u32();
        count += 1;
        cur = parent;
    }
    cur.as_u32()
}

/// Raízes de todos os processos com um dos nomes dados.
fn roots_named(sys: &sysinfo::System, names: &[String]) -> Vec<u32> {
    sys.processes()
        .iter()
        .filter(|(_, p)| {
            let n = p.name().to_string_lossy().to_lowercase();
            names.contains(&n)
        })
        .map(|(pid, _)| root_pid(sys, pid.as_u32()))
        .collect()
}

/// Raízes que ficam de fora agora: as dadas por PID e as dos programas pelo nome.
fn excluded_roots(sys: &sysinfo::System, pids: &[u32], names: &[String]) -> Vec<u32> {
    let mut roots: Vec<u32> = pids.iter().map(|&p| root_pid(sys, p)).collect();
    if !names.is_empty() {
        roots.extend(roots_named(sys, names));
    }
    roots.sort_unstable();
    roots.dedup();
    roots
}

/// Vigia dos programas ignorados pelo nome. O Discord aberto (ou reaberto)
/// depois de a transmissão começar é um processo que a captura não conhecia, e
/// a voz dele ia para a sala. Olha a lista numa thread à parte, para a leitura
/// dos processos não atrasar o som, e avisa quando ela muda.
struct ExcludeWatch {
    changed: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl ExcludeWatch {
    const EVERY: Duration = Duration::from_secs(2);

    fn spawn(pids: Vec<u32>, names: Vec<String>, current: Vec<u32>) -> Self {
        let changed = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let handle = if !names.is_empty() {
            let (c, s) = (changed.clone(), stop.clone());
            thread::Builder::new()
                .name("myscreen-exclude-watch".into())
                .spawn(move || {
                    let mut next = Instant::now() + Self::EVERY;
                    while !s.load(Ordering::SeqCst) {
                        thread::sleep(Duration::from_millis(50));
                        if Instant::now() < next {
                            continue;
                        }
                        if excluded_roots(&process_table(), &pids, &names) != current {
                            c.store(true, Ordering::SeqCst);
                            return;
                        }
                        next = Instant::now() + Self::EVERY;
                    }
                })
                .ok()
        } else {
            None
        };
        Self { changed, stop, handle }
    }

    fn changed(&self) -> bool {
        self.changed.load(Ordering::SeqCst)
    }
}

impl Drop for ExcludeWatch {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

pub fn root_of(pid: u32) -> u32 {
    root_pid(&process_table(), pid)
}

// ---------------------------------------------------------------- loopback

/// Uma captura de loopback por processo, já em estéreo 48 kHz f32.
struct Loopback {
    client: wasapi::AudioClient,
    capture: wasapi::AudioCaptureClient,
    event: wasapi::Handle,
    /// Canais pedidos ao Windows (os do dispositivo de saída).
    channels: usize,
    /// O que chegou do Windows, ainda em `channels` canais.
    raw: VecDeque<u8>,
    /// Já em estéreo f32.
    samples: VecDeque<f32>,
}

/// Canais do formato de mixagem da saída padrão (8 num fone 7.1).
fn device_channels() -> usize {
    wasapi::DeviceEnumerator::new()
        .and_then(|e| e.get_default_device(&wasapi::Direction::Render))
        .and_then(|d| d.get_iaudioclient())
        .and_then(|c| c.get_mixformat())
        .map(|f| f.get_nchannels() as usize)
        .unwrap_or(CHANNELS)
        .clamp(1, 8)
}

impl Loopback {
    fn open(pid: u32, include_tree: bool) -> Result<Self, String> {
        use wasapi::*;
        // Sem máscara de canais: com a máscara 7.1 o loopback por processo
        // entrega só silêncio; sem ela, os 8 canais chegam no nível certo.
        let channels = device_channels();
        let format = WaveFormat::new(32, 32, &SampleType::Float, SAMPLE_RATE, channels, None);
        let mut client = AudioClient::new_application_loopback_client(pid, include_tree)
            .map_err(|e| format!("loopback: {e}"))?;
        let mode = StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 0 };
        client
            .initialize_client(&format, &Direction::Capture, &mode)
            .map_err(|e| format!("initialize: {e}"))?;
        let event = client.set_get_eventhandle().map_err(|e| format!("event: {e}"))?;
        let capture = client.get_audiocaptureclient().map_err(|e| format!("capture: {e}"))?;
        client.start_stream().map_err(|e| format!("start: {e}"))?;
        Ok(Self { client, capture, event, channels, raw: VecDeque::new(), samples: VecDeque::new() })
    }

    /// Lê o que o Windows tiver; sem som tocando não chega nada (é normal).
    fn pull(&mut self) -> Result<(), String> {
        while self
            .capture
            .get_next_packet_size()
            .map_err(|e| format!("packet_size: {e}"))?
            .unwrap_or(0)
            > 0
        {
            self.capture
                .read_from_device_to_deque(&mut self.raw)
                .map_err(|e| format!("read: {e}"))?;
        }
        let frame_bytes = self.channels * 4;
        let complete_frames = self.raw.len() / frame_bytes;
        if complete_frames > 0 {
            let consumed = complete_frames * frame_bytes;
            let slice = self.raw.make_contiguous();
            let mut frame = [0f32; 8];
            for chunk in slice[..consumed].chunks_exact(frame_bytes) {
                for (v, bytes) in frame.iter_mut().take(self.channels).zip(chunk.chunks_exact(4)) {
                    *v = f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
                }
                let (l, r) = downmix(&frame[..self.channels]);
                self.samples.push_back(l);
                self.samples.push_back(r);
            }
            self.raw.drain(..consumed);
        }
        Ok(())
    }

    fn frames(&self) -> usize {
        self.samples.len() / CHANNELS
    }

    /// Soma `n` quadros em `mix` (faltando, completa com silêncio).
    fn mix_into(&mut self, mix: &mut [f32], n: usize) {
        let take = n.min(self.frames()) * CHANNELS;
        for (slot, v) in mix.iter_mut().zip(self.samples.drain(..take)) {
            *slot += v;
        }
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        let _ = self.client.stop_stream();
    }
}

// ---------------------------------------------------------------- estratégias

/// Uma captura só: o sistema menos uma árvore (`include_tree = false`) ou só
/// uma árvore (`include_tree = true`). Sem mixagem e sem atraso extra.
fn capture_single(
    shared: &Shared,
    generation: u64,
    pid: u32,
    include_tree: bool,
    watch: Option<&ExcludeWatch>,
) -> Result<(), String> {
    let mut lb = Loopback::open(pid, include_tree)?;
    let mut buf = vec![0f32; FRAMES_PER_PACKET * CHANNELS];
    while shared.keep_going(generation) && !watch.is_some_and(ExcludeWatch::changed) {
        let _ = lb.event.wait_for_event(100);
        lb.pull()?;
        let mut peak = 0f32;
        while lb.frames() >= FRAMES_PER_PACKET {
            buf.fill(0.0);
            lb.mix_into(&mut buf, FRAMES_PER_PACKET);
            shared.emit(&mut buf, &mut peak);
        }
        shared.update_level(peak);
    }
    Ok(())
}

/// Uma fonte da mistura: a captura de um programa roda na própria thread, porque
/// abrir o loopback de alguns apps leva segundos (o WhatsApp levou 4,7 s) e não
/// pode congelar as outras fontes. A thread só empurra amostras para a fila.
struct MixSource {
    queue: Arc<Mutex<VecDeque<f32>>>,
    stop: Arc<AtomicBool>,
    failed: Arc<AtomicBool>,
    primed: bool,
    handle: Option<JoinHandle<()>>,
}

impl MixSource {
    fn spawn(pid: u32, max_samples: usize) -> Self {
        let queue = Arc::new(Mutex::new(VecDeque::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let failed = Arc::new(AtomicBool::new(false));
        let (q, st, f) = (queue.clone(), stop.clone(), failed.clone());
        let handle = thread::Builder::new()
            .name(format!("myscreen-mix-{pid}"))
            .spawn(move || {
                let _com = ComGuard::enter();
                let mut lb = match Loopback::open(pid, true) {
                    Ok(lb) => lb,
                    Err(_) => {
                        f.store(true, Ordering::SeqCst);
                        return;
                    }
                };
                while !st.load(Ordering::SeqCst) {
                    let _ = lb.event.wait_for_event(100);
                    if st.load(Ordering::SeqCst) {
                        break;
                    }
                    if lb.pull().is_err() {
                        f.store(true, Ordering::SeqCst);
                        return;
                    }
                    if lb.samples.is_empty() {
                        continue;
                    }
                    let mut q = q.lock().unwrap();
                    q.extend(lb.samples.drain(..));
                    // Fila longa demais = esta fonte adiantou; corta o excesso para o
                    // atraso não crescer.
                    if q.len() > max_samples {
                        let extra = q.len() - max_samples / 5;
                        q.drain(..extra);
                    }
                }
            })
            .ok();
        if handle.is_none() {
            failed.store(true, Ordering::SeqCst);
        }
        Self { queue, stop, failed, primed: false, handle }
    }

    fn request_stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }

    fn try_join(&mut self) -> bool {
        if self.handle.as_ref().is_none_or(JoinHandle::is_finished) {
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
            true
        } else {
            false
        }
    }
}

impl Drop for MixSource {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

struct MixPool {
    active: HashMap<u32, MixSource>,
    retiring: Vec<MixSource>,
}

impl MixPool {
    fn new() -> Self {
        Self { active: HashMap::new(), retiring: Vec::new() }
    }

    fn retire(&mut self, mut src: MixSource) {
        src.request_stop();
        if !src.try_join() {
            self.retiring.push(src);
        }
    }

    fn reap_retiring(&mut self) {
        self.retiring.retain_mut(|src| !src.try_join());
    }
}

impl Drop for MixPool {
    fn drop(&mut self) {
        for src in self.active.values() {
            src.request_stop();
        }
        for src in &self.retiring {
            src.request_stop();
        }
        self.active.clear();
        self.retiring.clear();
    }
}

fn scan_audio_sessions(excluded_roots: &[u32], me: u32) -> Vec<u32> {
    let sys = process_table();
    let mut wanted: Vec<u32> = Vec::new();
    if let Ok(dev) =
        wasapi::DeviceEnumerator::new().and_then(|e| e.get_default_device(&wasapi::Direction::Render))
    {
        if let Ok(sessions) = dev
            .get_iaudiosessionmanager()
            .and_then(|m| m.get_audiosessionenumerator())
        {
            for i in 0..sessions.get_count().unwrap_or(0) {
                let Ok(pid) = sessions.get_session(i).and_then(|c| c.get_process_id()) else {
                    continue;
                };
                if pid == 0 || pid == me {
                    continue;
                }
                let root = root_pid(&sys, pid);
                if !excluded_roots.contains(&root) && !wanted.contains(&root) {
                    wanted.push(root);
                }
            }
        }
    }
    wanted
}

/// Thread dedicada para descobrir quais processos têm sessão de som a cada 1 s,
/// sem nunca travar o relógio de 10 ms da mistura.
struct SessionScanner {
    rx: mpsc::Receiver<Vec<u32>>,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl SessionScanner {
    const EVERY: Duration = Duration::from_secs(1);

    fn spawn(excluded_roots: Vec<u32>, me: u32) -> Self {
        let (tx, rx) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        let s = stop.clone();
        let handle = thread::Builder::new()
            .name("myscreen-session-scan".into())
            .spawn(move || {
                let _com = ComGuard::enter();
                while !s.load(Ordering::SeqCst) {
                    let wanted = scan_audio_sessions(&excluded_roots, me);
                    if tx.send(wanted).is_err() {
                        return;
                    }
                    let next = Instant::now() + Self::EVERY;
                    while Instant::now() < next && !s.load(Ordering::SeqCst) {
                        thread::sleep(Duration::from_millis(50));
                    }
                }
            })
            .ok();
        Self { rx, stop, handle }
    }

    fn latest(&self) -> Option<Vec<u32>> {
        self.rx.try_iter().last()
    }
}

impl Drop for SessionScanner {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Duas ou mais árvores excluídas: o Windows só sabe excluir UMA por captura.
/// Então o caminho se inverte: uma captura por programa que tem sessão de som
/// (menos os excluídos), misturadas aqui num relógio de 10 ms.
fn capture_mixed(
    shared: &Shared,
    generation: u64,
    excluded_roots: &[u32],
    watch: &ExcludeWatch,
) -> Result<(), String> {
    const PACKET: usize = FRAMES_PER_PACKET * CHANNELS;
    // 20 ms de folga por fonte antes de entrar na mistura: absorve o jitter
    // entre o relógio do Windows e o desta thread.
    const PRIME: usize = PACKET * 2;
    const MAX_QUEUE: usize = PACKET * 10;
    const FAIL_COOLDOWN: Duration = Duration::from_secs(10);

    let scanner = SessionScanner::spawn(excluded_roots.to_vec(), std::process::id());
    let mut pool = MixPool::new();
    let mut failed: HashMap<u32, Instant> = HashMap::new();
    let timer = HighResTimer::new();
    let mut next_emit = Instant::now();
    let mut buf = vec![0f32; PACKET];

    while shared.keep_going(generation) && !watch.changed() {
        pool.reap_retiring();
        if let Some(wanted) = scanner.latest() {
            failed.retain(|_, t| t.elapsed() < FAIL_COOLDOWN);
            let remove_pids: Vec<u32> = pool
                .active
                .iter()
                .filter_map(|(&pid, src)| {
                    let dead = src.failed.load(Ordering::SeqCst);
                    if dead {
                        failed.insert(pid, Instant::now());
                    }
                    (dead || !wanted.contains(&pid)).then_some(pid)
                })
                .collect();
            for pid in remove_pids {
                if let Some(src) = pool.active.remove(&pid) {
                    pool.retire(src);
                }
            }
            for pid in wanted {
                let recently_failed = failed.get(&pid).is_some_and(|t| t.elapsed() < FAIL_COOLDOWN);
                if !pool.active.contains_key(&pid) && !recently_failed {
                    pool.active.insert(pid, MixSource::spawn(pid, MAX_QUEUE));
                }
            }
        }

        let mut peak = 0f32;
        let mut emitted = false;
        let now = Instant::now();
        if now.duration_since(next_emit) > Duration::from_millis(100) {
            next_emit = now; // a thread ficou parada; não tenta recuperar o atraso
        }
        while now >= next_emit {
            buf.fill(0.0);
            for src in pool.active.values_mut() {
                let mut q = src.queue.lock().unwrap();
                if !src.primed && q.len() >= PRIME {
                    src.primed = true;
                }
                if src.primed {
                    let take = PACKET.min(q.len());
                    if take < PACKET {
                        src.primed = false; // acabou o som: volta a esperar folga
                    }
                    for (slot, v) in buf.iter_mut().zip(q.drain(..take)) {
                        *slot += v;
                    }
                }
            }
            shared.emit(&mut buf, &mut peak);
            emitted = true;
            next_emit += Duration::from_millis(10);
        }
        if emitted {
            shared.update_level(peak);
        }
        let wait = next_emit.saturating_duration_since(Instant::now());
        timer.sleep(wait.min(Duration::from_millis(10)));
    }
    Ok(())
}

fn capture_session(shared: &Shared) -> Result<(), String> {
    let generation = shared.generation.load(Ordering::SeqCst);
    let config = shared.config.lock().unwrap().clone();
    let sys = process_table();
    match config.mode {
        Mode::Include => {
            let Some(&pid) = config.pids.first() else {
                return Err("nenhum processo para capturar".into());
            };
            capture_single(shared, generation, root_pid(&sys, pid), true, None)
        }
        Mode::Exclude => {
            let roots = excluded_roots(&sys, &config.pids, &config.exclude_names);
            drop(sys);
            // Mudou quem fica de fora: a sessão termina bem e `run` abre outra.
            let watch = ExcludeWatch::spawn(config.pids, config.exclude_names, roots.clone());
            match roots.as_slice() {
                // Excluir só este processo = capturar o sistema inteiro.
                [] => capture_single(shared, generation, std::process::id(), false, Some(&watch)),
                [one] => capture_single(shared, generation, *one, false, Some(&watch)),
                many => capture_mixed(shared, generation, many, &watch),
            }
        }
    }
}

/// Laço da thread de captura. Uma falha vira aviso e nova tentativa em 2 s; a
/// configuração nova (geração) reinicia a captura sem derrubar a thread.
pub fn run(shared: Arc<Shared>) {
    let _com = ComGuard::enter();
    let mut reported: Option<String> = None;
    while shared.running.load(Ordering::SeqCst) {
        match capture_session(&shared) {
            Ok(()) => reported = None,
            Err(e) => {
                if reported.as_deref() != Some(e.as_str()) {
                    shared.report_error(e.clone());
                    reported = Some(e);
                }
                shared.level.store(0f32.to_bits(), Ordering::Relaxed);
                let until = Instant::now() + Duration::from_secs(2);
                while Instant::now() < until && shared.running.load(Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wait(watch: &ExcludeWatch, limit: Duration) -> bool {
        let until = Instant::now() + limit;
        while Instant::now() < until && !watch.changed() {
            thread::sleep(Duration::from_millis(50));
        }
        watch.changed()
    }

    #[test]
    fn vigia_avisa_quando_um_programa_ignorado_abre() {
        // `ping` faz o papel do Discord: não estava aberto quando a captura começou.
        let names = vec!["ping.exe".to_string()];
        let me = vec![std::process::id()];
        let before = excluded_roots(&process_table(), &me, &names);
        let watch = ExcludeWatch::spawn(me.clone(), names.clone(), before.clone());
        let mut child = std::process::Command::new("ping")
            .args(["-n", "10", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let noticed = wait(&watch, Duration::from_secs(6));
        let now = excluded_roots(&process_table(), &me, &names);
        let _ = child.kill();
        let _ = child.wait();
        assert!(noticed);
        assert_ne!(now, before);
    }

    #[test]
    fn vigia_sem_nomes_nunca_reinicia_a_captura() {
        let watch = ExcludeWatch::spawn(vec![std::process::id()], Vec::new(), Vec::new());
        assert!(!wait(&watch, Duration::from_millis(300)));
    }
}
