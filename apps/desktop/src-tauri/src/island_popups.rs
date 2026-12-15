//! More moments for the island's smart popups, on their own slow thread:
//! a Bluetooth device connecting (with its battery when Windows knows it),
//! Wi-Fi joining or dropping, and a new screenshot. Each runs only while its
//! island setting is on.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

use crate::island::ISLAND_LABEL;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BtDevice {
    pub id: String,
    pub name: String,
    /// "headphones" | "speaker" | "mouse" | "keyboard" | "controller" | "phone" | "watch" | "other"
    pub kind: String,
    /// 0..=100 when Windows reports it.
    pub battery: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEvent {
    pub device: BtDevice,
    pub connected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiEvent {
    /// None: disconnected.
    pub ssid: Option<String>,
    pub signal: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub name: String,
    pub path: String,
}

/// Device kind from its name when the Bluetooth class doesn't say.
pub fn kind_from_name(name: &str) -> &'static str {
    let n = name.to_ascii_lowercase();
    let has = |ks: &[&str]| ks.iter().any(|k| n.contains(k));
    if has(&["airpods", "buds", "headphone", "headset", "wh-", "wf-", "earbud", "beats", "jabra", "bose qc", "soundcore life"]) {
        "headphones"
    } else if has(&["speaker", "jbl", "soundlink", "boom", "flip", "charge "]) {
        "speaker"
    } else if has(&["mouse", "mx master", "mx anywhere", "trackpad"]) {
        "mouse"
    } else if has(&["keyboard", "keys", "mx keys", "k380"]) {
        "keyboard"
    } else if has(&["controller", "xbox", "dualsense", "dualshock", "gamepad", "joy-con", "pro controller"]) {
        "controller"
    } else if has(&["iphone", "galaxy", "pixel", "phone", "redmi", "oneplus"]) {
        "phone"
    } else if has(&["watch", "band"]) {
        "watch"
    } else {
        "other"
    }
}

/// What changed between two device lists: (connected now, gone now).
pub fn diff(prev: &[BtDevice], now: &[BtDevice]) -> (Vec<BtDevice>, Vec<BtDevice>) {
    let added = now.iter().filter(|d| !prev.iter().any(|p| p.id == d.id)).cloned().collect();
    let gone = prev.iter().filter(|p| !now.iter().any(|d| d.id == p.id)).cloned().collect();
    (added, gone)
}

fn on<R: Runtime>(app: &AppHandle<R>, key: &str) -> bool {
    crate::settings::get(app, key) == "1"
}

fn emit<R: Runtime, S: Serialize + Clone>(app: &AppHandle<R>, event: &str, payload: S) {
    let _ = app.emit_to(tauri::EventTarget::webview_window(ISLAND_LABEL), event, payload);
}

pub fn start<R: Runtime>(app: AppHandle<R>) {
    let _ = std::thread::Builder::new().name("island-popups".into()).spawn(move || {
        platform::init();
        let mut devices: Option<Vec<BtDevice>> = None;
        let mut wifi: Option<Option<String>> = None;
        let mut shots = platform::Shots::default();
        let mut tick = 0u32;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            if crate::companions::QUITTING.load(std::sync::atomic::Ordering::Relaxed) {
                return;
            }
            tick = tick.wrapping_add(1);
            if on(&app, "island.devices") {
                let now = platform::connected_devices();
                if let Some(prev) = &devices {
                    let (added, gone) = diff(prev, &now);
                    for mut d in added {
                        d.battery = platform::battery(&d.id);
                        emit(&app, "island://device", DeviceEvent { device: d, connected: true });
                    }
                    for d in gone {
                        emit(&app, "island://device", DeviceEvent { device: d, connected: false });
                    }
                }
                devices = Some(now);
            } else {
                devices = None;
            }
            // Wi-Fi every 4 s is plenty.
            if tick % 2 == 0 {
                if on(&app, "island.wifi") {
                    let cur = crate::net::current();
                    let ssid = cur.as_ref().map(|c| c.0.clone());
                    if let Some(prev) = &wifi {
                        if *prev != ssid {
                            emit(&app, "island://wifi", WifiEvent { ssid: ssid.clone(), signal: cur.map(|c| c.1).unwrap_or(0) });
                        }
                    }
                    wifi = Some(ssid);
                } else {
                    wifi = None;
                }
            }
            if on(&app, "island.screenshots") {
                for s in shots.poll() {
                    emit(&app, "island://screenshot", s);
                }
            } else {
                shots = Default::default();
            }
        }
    });
}

/// Paired devices that are connected right now (for Quick Controls).
#[tauri::command(async)]
pub fn island_devices() -> Vec<BtDevice> {
    platform::init();
    let mut list = platform::connected_devices();
    for d in &mut list {
        d.battery = platform::battery(&d.id);
    }
    list
}

#[cfg(windows)]
mod platform {
    use super::{kind_from_name, BtDevice, Shot};
    use std::collections::HashSet;
    use std::path::PathBuf;
    use std::time::SystemTime;
    use windows::core::{Interface, HSTRING};
    use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice, BluetoothMajorClass};
    use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationKind};
    use windows_collections::IIterable;
    use windows::Foundation::IReference;

    const CONTAINER: &str = "System.Devices.ContainerId";
    /// The same id on Bluetooth association endpoints (what the connection selectors return).
    const AEP_CONTAINER: &str = "System.Devices.Aep.ContainerId";
    /// DEVPKEY_Bluetooth_Battery: the battery level Windows shows in Settings.
    const BATTERY: &str = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";

    pub fn init() {
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        // SAFETY: per-thread WinRT init.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
    }

    fn props(names: &[&str]) -> IIterable<HSTRING> {
        IIterable::<HSTRING>::from(names.iter().map(|n| HSTRING::from(*n)).collect::<Vec<_>>())
    }

    fn container_of(d: &DeviceInformation) -> Option<String> {
        let props = d.Properties().ok()?;
        [AEP_CONTAINER, CONTAINER].iter().find_map(|k| {
            let v = props.Lookup(&HSTRING::from(*k)).ok()?;
            let g = v.cast::<IReference<windows::core::GUID>>().ok()?.Value().ok()?;
            Some(format!("{{{g:?}}}"))
        })
    }

    fn classic_kind(id: &HSTRING) -> Option<&'static str> {
        let dev = BluetoothDevice::FromIdAsync(id).ok()?.get().ok()?;
        let major = dev.ClassOfDevice().ok()?.MajorClass().ok()?;
        Some(match major {
            BluetoothMajorClass::AudioVideo => "headphones",
            BluetoothMajorClass::Peripheral => "mouse",
            BluetoothMajorClass::Phone => "phone",
            BluetoothMajorClass::Wearable => "watch",
            BluetoothMajorClass::Toy => "controller",
            _ => return None,
        })
    }

    /// Connected Bluetooth devices (classic and LE), keyed by their container so
    /// one pair of earbuds is one device.
    pub fn connected_devices() -> Vec<BtDevice> {
        let mut out: Vec<BtDevice> = Vec::new();
        let selectors = [
            (BluetoothDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected), true),
            (BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected), false),
        ];
        for (sel, classic) in selectors {
            let Ok(sel) = sel else { continue };
            let Ok(list) = DeviceInformation::FindAllAsyncAqsFilterAndAdditionalProperties(&sel, &props(&[CONTAINER, AEP_CONTAINER])).and_then(|op| op.get()) else {
                continue;
            };
            for d in list {
                let name = d.Name().map(|n| n.to_string().trim().to_string()).unwrap_or_default();
                if name.is_empty() {
                    continue;
                }
                let id = container_of(&d).unwrap_or_else(|| d.Id().map(|i| i.to_string()).unwrap_or_default());
                if out.iter().any(|o| o.id == id) {
                    continue;
                }
                let by_name = kind_from_name(&name);
                let kind = if by_name != "other" { by_name } else if classic { d.Id().ok().and_then(|i| classic_kind(&i)).unwrap_or("other") } else { "other" };
                out.push(BtDevice { id, name, kind: kind.into(), battery: None });
            }
        }
        out
    }

    #[cfg(test)]
    pub fn paired_names() -> Vec<(String, String, Option<u8>)> {
        let sel = BluetoothDevice::GetDeviceSelectorFromPairingState(true).unwrap();
        let list = DeviceInformation::FindAllAsyncAqsFilterAndAdditionalProperties(&sel, &props(&[CONTAINER, AEP_CONTAINER])).unwrap().get().unwrap();
        list.into_iter()
            .map(|d| {
                let c = container_of(&d).unwrap_or_default();
                (d.Name().unwrap().to_string(), c.clone(), battery(&c))
            })
            .collect()
    }

    /// Battery of a device container, from any of its device nodes that reports one.
    pub fn battery(container: &str) -> Option<u8> {
        if !container.starts_with('{') || container.len() > 40 || !container.chars().all(|c| c.is_ascii_hexdigit() || "{}-".contains(c)) {
            return None;
        }
        let aqs = HSTRING::from(format!("{CONTAINER}:=\"{container}\""));
        let list = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(&aqs, &props(&[BATTERY]), DeviceInformationKind::Device)
            .and_then(|op| op.get())
            .ok()?;
        list.into_iter().find_map(|d| {
            let v = d.Properties().ok()?.Lookup(&HSTRING::from(BATTERY)).ok()?;
            let b = v.cast::<IReference<u8>>().ok()?.Value().ok()?;
            (b <= 100).then_some(b)
        })
    }

    fn screenshots_dir() -> Option<PathBuf> {
        use windows::Win32::System::Com::CoTaskMemFree;
        use windows::Win32::UI::Shell::{FOLDERID_Screenshots, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
        // SAFETY: the returned string is freed after copying.
        unsafe {
            let p = SHGetKnownFolderPath(&FOLDERID_Screenshots, KF_FLAG_DEFAULT, None).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as _));
            s.map(PathBuf::from)
        }
    }

    /// New pictures in the Screenshots folder (Win+PrtScn and Snipping Tool save there).
    #[derive(Default)]
    pub struct Shots {
        dir: Option<PathBuf>,
        stamp: Option<SystemTime>,
        seen: Option<HashSet<String>>,
    }

    impl Shots {
        pub fn poll(&mut self) -> Vec<Shot> {
            if self.dir.is_none() {
                self.dir = screenshots_dir();
            }
            let Some(dir) = self.dir.clone() else { return vec![] };
            let stamp = std::fs::metadata(&dir).and_then(|m| m.modified()).ok();
            if stamp.is_some() && stamp == self.stamp {
                return vec![];
            }
            self.stamp = stamp;
            let Ok(rd) = std::fs::read_dir(&dir) else { return vec![] };
            let now: HashSet<String> = rd.flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
            let fresh = match &self.seen {
                None => vec![],
                Some(seen) => now
                    .iter()
                    .filter(|n| !seen.contains(*n) && is_picture(n))
                    .map(|n| Shot { name: n.clone(), path: dir.join(n).to_string_lossy().into_owned() })
                    .collect(),
            };
            self.seen = Some(now);
            fresh
        }
    }

    fn is_picture(name: &str) -> bool {
        let l = name.to_ascii_lowercase();
        l.ends_with(".png") || l.ends_with(".jpg") || l.ends_with(".jpeg")
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{BtDevice, Shot};
    pub fn init() {}
    pub fn connected_devices() -> Vec<BtDevice> {
        Vec::new()
    }
    pub fn battery(_: &str) -> Option<u8> {
        None
    }
    #[derive(Default)]
    pub struct Shots;
    impl Shots {
        pub fn poll(&mut self) -> Vec<Shot> {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{diff, kind_from_name, BtDevice};

    fn d(id: &str) -> BtDevice {
        BtDevice { id: id.into(), name: id.into(), kind: "other".into(), battery: None }
    }

    #[test]
    fn device_kinds_from_names() {
        assert_eq!(kind_from_name("Galaxy Buds2 Pro"), "headphones");
        assert_eq!(kind_from_name("MX Master 3S"), "mouse");
        assert_eq!(kind_from_name("Xbox Wireless Controller"), "controller");
        assert_eq!(kind_from_name("JBL Flip 6"), "speaker");
        assert_eq!(kind_from_name("Living room"), "other");
    }

    #[test]
    fn connects_and_disconnects() {
        let (added, gone) = diff(&[d("a"), d("b")], &[d("b"), d("c")]);
        assert_eq!(added.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["c"]);
        assert_eq!(gone.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["a"]);
    }

    #[test]
    fn lists_devices_without_crashing() {
        super::platform::init();
        let _ = super::platform::connected_devices();
    }
}

#[cfg(test)]
mod live {
    #[test]
    #[ignore]
    fn live_devices() {
        println!("connected: {:#?}", super::island_devices());
        super::platform::init();
        let paired = super::platform::paired_names();
        println!("paired via the same API: {} {:?}", paired.len(), paired.iter().take(4).collect::<Vec<_>>());
    }
}
