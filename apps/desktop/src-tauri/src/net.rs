//! Wi-Fi for the dock tray and the island's Quick Controls: the connected
//! network, nearby networks, and joining a network this PC already knows.
//!
//! Windows 11 24H2+ hides network names from desktop apps unless "Let desktop
//! apps access your location" is on; then `names_hidden` is true and the UI
//! offers that setting instead of an empty list.

use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WifiNetwork {
    pub ssid: String,
    /// 0..=100
    pub signal: u8,
    pub secure: bool,
    /// This PC has a saved profile for it (it can join without a password).
    pub known: bool,
    pub connected: bool,
    /// Saved profile name to connect with.
    pub profile: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WifiState {
    /// No Wi-Fi adapter at all.
    pub available: bool,
    /// The radio is on.
    pub on: bool,
    pub connected: Option<WifiNetwork>,
    pub networks: Vec<WifiNetwork>,
    pub names_hidden: bool,
    /// Online through a cable instead.
    pub wired: bool,
}

/// One entry per network name: the strongest, with "known"/"connected" merged.
pub fn dedupe(mut list: Vec<WifiNetwork>) -> Vec<WifiNetwork> {
    let mut out: Vec<WifiNetwork> = Vec::new();
    list.sort_by(|a, b| b.connected.cmp(&a.connected).then(b.signal.cmp(&a.signal)));
    for n in list {
        if n.ssid.is_empty() {
            continue;
        }
        match out.iter_mut().find(|o| o.ssid == n.ssid) {
            Some(o) => {
                o.known |= n.known;
                o.connected |= n.connected;
                if o.profile.is_empty() {
                    o.profile = n.profile;
                }
            }
            None => out.push(n),
        }
    }
    // Connected first, then known, then by signal.
    out.sort_by(|a, b| b.connected.cmp(&a.connected).then(b.known.cmp(&a.known)).then(b.signal.cmp(&a.signal)));
    out.truncate(16);
    out
}

#[tauri::command]
pub async fn net_wifi(scan: bool) -> WifiState {
    tauri::async_runtime::spawn_blocking(move || platform::state(scan)).await.unwrap_or_default()
}

/// Join a known network by its saved profile; new networks open Windows Settings instead.
#[tauri::command]
pub async fn net_wifi_connect(profile: String) -> Result<WifiState, String> {
    if profile.is_empty() || profile.len() > 256 {
        return Err("Choose a network first.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        platform::connect(&profile)?;
        // Give Windows a moment to associate before reading the state back.
        std::thread::sleep(std::time::Duration::from_millis(1500));
        Ok(platform::state(false))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn net_wifi_disconnect() -> Result<WifiState, String> {
    tauri::async_runtime::spawn_blocking(|| {
        platform::disconnect()?;
        Ok(platform::state(false))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The connected Wi-Fi network's name and signal, for change popups.
pub fn current() -> Option<(String, u8)> {
    let s = platform::state(false);
    s.connected.filter(|n| !n.ssid.is_empty()).map(|n| (n.ssid, n.signal))
}

#[cfg(windows)]
mod platform {
    use super::{dedupe, WifiNetwork, WifiState};
    use windows::core::{GUID, PCWSTR};
    use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, HANDLE};
    use windows::Win32::NetworkManagement::WiFi::{
        wlan_connection_mode_profile, wlan_interface_state_connected, wlan_intf_opcode_current_connection, wlan_intf_opcode_radio_state, WlanCloseHandle,
        WlanConnect, WlanDisconnect, WlanEnumInterfaces, WlanFreeMemory, WlanGetAvailableNetworkList, WlanOpenHandle, WlanQueryInterface, WlanScan,
        dot11_BSS_type_any, dot11_radio_state_on, DOT11_SSID, WLAN_AVAILABLE_NETWORK_CONNECTED, WLAN_AVAILABLE_NETWORK_HAS_PROFILE, WLAN_AVAILABLE_NETWORK_LIST,
        WLAN_CONNECTION_ATTRIBUTES, WLAN_CONNECTION_PARAMETERS, WLAN_INTERFACE_INFO_LIST, WLAN_RADIO_STATE,
    };

    struct Client(HANDLE);
    impl Drop for Client {
        fn drop(&mut self) {
            // SAFETY: our own WLAN handle.
            unsafe { WlanCloseHandle(self.0, None) };
        }
    }

    fn open() -> Option<Client> {
        let (mut ver, mut h) = (0u32, HANDLE::default());
        // SAFETY: out-params.
        (unsafe { WlanOpenHandle(2, None, &mut ver, &mut h) } == 0).then_some(Client(h))
    }

    /// The first Wi-Fi adapter and whether it is connected.
    fn interface(c: &Client) -> Option<(GUID, bool)> {
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        // SAFETY: the list is freed below; items are read within its count.
        unsafe {
            if WlanEnumInterfaces(c.0, None, &mut list) != 0 || list.is_null() {
                return None;
            }
            let l = &*list;
            let out = (l.dwNumberOfItems > 0).then(|| {
                let i = &*l.InterfaceInfo.as_ptr();
                (i.InterfaceGuid, i.isState == wlan_interface_state_connected)
            });
            WlanFreeMemory(list as _);
            out
        }
    }

    fn ssid(s: &DOT11_SSID) -> String {
        String::from_utf8_lossy(&s.ucSSID[..(s.uSSIDLength as usize).min(32)]).into_owned()
    }

    fn wide(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    fn radio_on(c: &Client, g: &GUID) -> bool {
        let (mut size, mut data) = (0u32, std::ptr::null_mut());
        // SAFETY: WLAN-allocated data, freed below.
        unsafe {
            if WlanQueryInterface(c.0, g, wlan_intf_opcode_radio_state, None, &mut size, &mut data, None) != 0 || data.is_null() {
                return true;
            }
            let r = &*(data as *const WLAN_RADIO_STATE);
            let on = r.dwNumberOfPhys == 0 || r.PhyRadioState[..r.dwNumberOfPhys.min(64) as usize].iter().any(|p| p.dot11SoftwareRadioState == dot11_radio_state_on);
            WlanFreeMemory(data);
            on
        }
    }

    pub fn state(scan: bool) -> WifiState {
        let wired = online_wired();
        let Some(c) = open() else { return WifiState { wired, ..Default::default() } };
        let Some((g, is_connected)) = interface(&c) else { return WifiState { wired, ..Default::default() } };
        let on = radio_on(&c, &g);
        if scan && on {
            // SAFETY: asks the driver for a fresh scan; results arrive within ~4 s, the next call sees them.
            unsafe { WlanScan(c.0, &g, None, None, None) };
        }
        let mut hidden = false;
        let mut connected = None;
        if is_connected {
            let (mut size, mut data) = (0u32, std::ptr::null_mut());
            // SAFETY: WLAN-allocated data, freed below.
            unsafe {
                let r = WlanQueryInterface(c.0, &g, wlan_intf_opcode_current_connection, None, &mut size, &mut data, None);
                if r == ERROR_ACCESS_DENIED.0 {
                    hidden = true;
                } else if r == 0 && !data.is_null() {
                    let a = &*(data as *const WLAN_CONNECTION_ATTRIBUTES);
                    let assoc = &a.wlanAssociationAttributes;
                    connected = Some(WifiNetwork {
                        ssid: ssid(&assoc.dot11Ssid),
                        signal: assoc.wlanSignalQuality.min(100) as u8,
                        secure: a.wlanSecurityAttributes.bSecurityEnabled.as_bool(),
                        known: true,
                        connected: true,
                        profile: wide(&a.strProfileName),
                    });
                    WlanFreeMemory(data);
                }
            }
        }
        let mut networks = Vec::new();
        if on {
            let mut list: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
            // SAFETY: list freed below; entries read within its count.
            unsafe {
                let r = WlanGetAvailableNetworkList(c.0, &g, 0, None, &mut list);
                if r == ERROR_ACCESS_DENIED.0 {
                    hidden = true;
                } else if r == 0 && !list.is_null() {
                    let l = &*list;
                    let items = std::slice::from_raw_parts(l.Network.as_ptr(), l.dwNumberOfItems as usize);
                    for n in items {
                        networks.push(WifiNetwork {
                            ssid: ssid(&n.dot11Ssid),
                            signal: n.wlanSignalQuality.min(100) as u8,
                            secure: n.bSecurityEnabled.as_bool(),
                            known: n.dwFlags & WLAN_AVAILABLE_NETWORK_HAS_PROFILE != 0,
                            connected: n.dwFlags & WLAN_AVAILABLE_NETWORK_CONNECTED != 0,
                            profile: wide(&n.strProfileName),
                        });
                    }
                    WlanFreeMemory(list as _);
                }
            }
        }
        // A blank name everywhere also means Windows is hiding names.
        if is_connected && connected.as_ref().is_some_and(|n| n.ssid.is_empty()) {
            hidden = true;
        }
        WifiState { available: true, on, connected, networks: dedupe(networks), names_hidden: hidden, wired }
    }

    pub fn connect(profile: &str) -> Result<(), String> {
        let c = open().ok_or("Wi-Fi isn't available.")?;
        let (g, _) = interface(&c).ok_or("This PC has no Wi-Fi.")?;
        let name: Vec<u16> = profile.encode_utf16().chain(Some(0)).collect();
        let p = WLAN_CONNECTION_PARAMETERS {
            wlanConnectionMode: wlan_connection_mode_profile,
            strProfile: PCWSTR(name.as_ptr()),
            dot11BssType: dot11_BSS_type_any,
            ..Default::default()
        };
        // SAFETY: parameters live for the call; profile string is NUL-terminated.
        match unsafe { WlanConnect(c.0, &g, &p, None) } {
            0 => Ok(()),
            _ => Err("Couldn't join that network. Try it from Windows Settings.".into()),
        }
    }

    pub fn disconnect() -> Result<(), String> {
        let c = open().ok_or("Wi-Fi isn't available.")?;
        let (g, _) = interface(&c).ok_or("This PC has no Wi-Fi.")?;
        // SAFETY: valid handle and interface.
        match unsafe { WlanDisconnect(c.0, &g, None) } {
            0 => Ok(()),
            _ => Err("Couldn't disconnect.".into()),
        }
    }

    /// Online through Ethernet (the internet profile isn't a Wi-Fi one).
    fn online_wired() -> bool {
        use windows::Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation};
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        // SAFETY: per-thread WinRT init (blocking-pool threads start without it); repeats are harmless.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let Ok(p) = NetworkInformation::GetInternetConnectionProfile() else { return false };
        let internet = p.GetNetworkConnectivityLevel().map(|l| l == NetworkConnectivityLevel::InternetAccess).unwrap_or(false);
        internet && !p.IsWlanConnectionProfile().unwrap_or(true)
    }
}

#[cfg(not(windows))]
mod platform {
    use super::WifiState;
    pub fn state(_: bool) -> WifiState {
        WifiState::default()
    }
    pub fn connect(_: &str) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
    pub fn disconnect() -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    pub fn net_wifi_blocking() -> super::WifiState {
        super::platform::state(false)
    }

    use super::{dedupe, WifiNetwork};

    fn n(ssid: &str, signal: u8, known: bool, connected: bool) -> WifiNetwork {
        WifiNetwork { ssid: ssid.into(), signal, secure: true, known, connected, profile: if known { ssid.into() } else { String::new() } }
    }

    #[test]
    fn one_row_per_network_connected_then_known_then_strongest() {
        let list = vec![n("Cafe", 40, false, false), n("Home", 30, true, false), n("Home", 80, false, false), n("Office", 90, false, false), n("", 99, false, false), n("Phone", 20, true, true)];
        let out = dedupe(list);
        let names: Vec<_> = out.iter().map(|x| x.ssid.as_str()).collect();
        assert_eq!(names, ["Phone", "Home", "Office", "Cafe"]);
        // The strongest "Home" is kept, and it stays known with its profile.
        assert_eq!(out[1].signal, 80);
        assert!(out[1].known);
        assert_eq!(out[1].profile, "Home");
    }

    #[test]
    fn reads_wifi_without_crashing() {
        let _ = super::platform::state(false);
    }
}


