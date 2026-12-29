//! Vigia do dispositivo de saída padrão do Windows (Core Audio / WASAPI).
//!
//! No Windows, trocar o alto-falante padrão na barra de tarefas (com os dois
//! aparelhos plugados) nem sempre dispara `navigator.mediaDevices`'s
//! `devicechange` no Chromium. Este vigia escuta `IMMNotificationClient`
//! direto no Windows e avisa o app na hora.

#[cfg(windows)]
pub mod sys {
    use std::sync::mpsc;
    use std::sync::{Arc, Mutex};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    use windows::core::{implement, PCWSTR, Result as WinResult};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::Media::Audio::{
        eConsole, eMultimedia, eRender, EDataFlow, ERole, IMMDeviceEnumerator,
        IMMNotificationClient, IMMNotificationClient_Impl, MMDeviceEnumerator, DEVICE_STATE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    /// Janela para juntar a dupla `eConsole` + `eMultimedia` que o Windows manda seguida.
    const COALESCE_MS: u64 = 40;

    enum Signal {
        Changed,
        Stop,
    }

    #[implement(IMMNotificationClient)]
    struct Client {
        tx: mpsc::SyncSender<Signal>,
    }

    impl Client {
        fn notify(&self) {
            // Nunca chama COM dentro do callback do Core Audio (risco de deadlock):
            // só acorda a thread do vigia.
            let _ = self.tx.try_send(Signal::Changed);
        }
    }

    impl IMMNotificationClient_Impl for Client_Impl {
        fn OnDeviceStateChanged(&self, _pwstrdeviceid: &PCWSTR, _dwnewstate: DEVICE_STATE) -> WinResult<()> {
            self.notify();
            Ok(())
        }

        fn OnDeviceAdded(&self, _pwstrdeviceid: &PCWSTR) -> WinResult<()> {
            self.notify();
            Ok(())
        }

        fn OnDeviceRemoved(&self, _pwstrdeviceid: &PCWSTR) -> WinResult<()> {
            self.notify();
            Ok(())
        }

        fn OnDefaultDeviceChanged(
            &self,
            flow: EDataFlow,
            role: ERole,
            _pwstrdefaultdeviceid: &PCWSTR,
        ) -> WinResult<()> {
            if flow == eRender && (role == eConsole || role == eMultimedia) {
                self.notify();
            }
            Ok(())
        }

        fn OnPropertyValueChanged(&self, _pwstrdeviceid: &PCWSTR, _key: &PROPERTYKEY) -> WinResult<()> {
            Ok(())
        }
    }

    fn current_default_output_name() -> String {
        wasapi::DeviceEnumerator::new()
            .and_then(|e| e.get_default_device(&wasapi::Direction::Render))
            .and_then(|d| d.get_friendlyname())
            .unwrap_or_default()
    }

    struct Watcher {
        tx: mpsc::SyncSender<Signal>,
        handle: Option<JoinHandle<()>>,
    }

    static WATCHER: Mutex<Option<Watcher>> = Mutex::new(None);

    pub fn start(on_change: Box<dyn Fn(String) + Send + Sync>) -> Result<(), String> {
        stop();
        let (tx, rx) = mpsc::sync_channel::<Signal>(4);
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);
        let notify_tx = tx.clone();
        let cb: Arc<dyn Fn(String) + Send + Sync> = Arc::from(on_change);

        let handle = thread::Builder::new()
            .name("myscreen-output-watch".into())
            .spawn(move || {
                let com_ok = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };
                let setup = (|| -> WinResult<(IMMDeviceEnumerator, IMMNotificationClient)> {
                    let enumerator: IMMDeviceEnumerator =
                        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)? };
                    let client: IMMNotificationClient = Client { tx: notify_tx }.into();
                    unsafe { enumerator.RegisterEndpointNotificationCallback(&client)? };
                    Ok((enumerator, client))
                })();

                let (enumerator, client) = match setup {
                    Ok(pair) => {
                        let _ = ready_tx.send(Ok(()));
                        pair
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("IMMDeviceEnumerator: {e}")));
                        if com_ok {
                            unsafe { CoUninitialize() };
                        }
                        return;
                    }
                };

                // Informa a saída padrão atual logo ao ligar o vigia.
                cb(current_default_output_name());

                loop {
                    match rx.recv() {
                        Ok(Signal::Changed) => {
                            // Junta rajadas (ex.: eConsole seguido de eMultimedia).
                            let mut stopped = false;
                            while let Ok(sig) = rx.recv_timeout(Duration::from_millis(COALESCE_MS)) {
                                if matches!(sig, Signal::Stop) {
                                    stopped = true;
                                    break;
                                }
                            }
                            if stopped {
                                break;
                            }
                            cb(current_default_output_name());
                        }
                        Ok(Signal::Stop) | Err(_) => break,
                    }
                }

                let _ = unsafe { enumerator.UnregisterEndpointNotificationCallback(&client) };
                drop(client);
                drop(enumerator);
                if com_ok {
                    unsafe { CoUninitialize() };
                }
            })
            .map_err(|e| format!("thread: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(())) => {
                *WATCHER.lock().unwrap() = Some(Watcher { tx, handle: Some(handle) });
                Ok(())
            }
            Ok(Err(e)) => {
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                let _ = handle.join();
                Err("vigia de saída encerrou antes de começar".into())
            }
        }
    }

    pub fn stop() {
        let prev = WATCHER.lock().unwrap().take();
        if let Some(mut w) = prev {
            let _ = w.tx.try_send(Signal::Stop);
            if let Some(h) = w.handle.take() {
                let _ = h.join();
            }
        }
    }
}

#[cfg(not(windows))]
pub mod sys {
    pub fn start(_on_change: Box<dyn Fn(String) + Send + Sync>) -> Result<(), String> {
        Ok(())
    }

    pub fn stop() {}
}

#[cfg(test)]
mod tests {
    use super::sys;

    #[test]
    fn vigia_liga_e_para_sem_travar() {
        // Em CI sem serviço de áudio o Windows pode recusar o enumerador; o que
        // não pode acontecer é pânico ou travar ao parar.
        let _ = sys::start(Box::new(|_| {}));
        sys::stop();
        sys::stop();
    }
}
