//! Screen brightness for the Cloudy menu. Laptop panels go through WMI
//! (`WmiMonitorBrightness`); external monitors through DDC/CI. Returns
//! `None` when neither works (most desktop monitors over HDMI without DDC/CI).

/// Current brightness (0..=100) of the screen under the cursor, if Windows can change it.
#[tauri::command]
pub async fn dock_brightness() -> Option<u8> {
    tauri::async_runtime::spawn_blocking(platform::get).await.ok().flatten()
}

/// Set brightness (0..=100). Returns the value the screen reports afterwards.
#[tauri::command]
pub async fn dock_brightness_set(value: u8) -> Result<u8, String> {
    let v = value.min(100);
    tauri::async_runtime::spawn_blocking(move || platform::set(v))
        .await
        .map_err(|e| e.to_string())?
}

/// Map a DDC/CI reading in `[min, max]` to 0..=100 and back.
fn to_pct(cur: u32, min: u32, max: u32) -> u8 {
    if max <= min {
        return 0;
    }
    (((cur.clamp(min, max) - min) as f64 * 100.0 / (max - min) as f64).round()) as u8
}

fn from_pct(pct: u8, min: u32, max: u32) -> u32 {
    if max <= min {
        return min;
    }
    min + ((pct.min(100) as f64 / 100.0) * (max - min) as f64).round() as u32
}

#[cfg(windows)]
mod platform {
    use super::{from_pct, to_pct};
    use std::mem::ManuallyDrop;
    use windows::core::{BSTR, PCWSTR};
    use windows::Win32::Devices::Display::{
        DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR,
        SetMonitorBrightness, PHYSICAL_MONITOR,
    };
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL,
        RPC_C_IMP_LEVEL_IMPERSONATE,
    };
    use windows::Win32::System::Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE};
    use windows::Win32::System::Variant::{VARIANT, VARIANT_0, VARIANT_0_0, VARIANT_0_0_0, VT_I4, VT_UI1};
    use windows::Win32::System::Wmi::{
        IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_INFINITE,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    fn variant(vt: windows::Win32::System::Variant::VARENUM, val: VARIANT_0_0_0) -> VARIANT {
        VARIANT { Anonymous: VARIANT_0 { Anonymous: ManuallyDrop::new(VARIANT_0_0 { vt, wReserved1: 0, wReserved2: 0, wReserved3: 0, Anonymous: val }) } }
    }

    /// Small unsigned number out of a WMI property (uint8 arrives as VT_UI1, sometimes VT_I4).
    fn as_u32(v: &VARIANT) -> Option<u32> {
        // SAFETY: reading the union member that `vt` says is live.
        unsafe {
            let inner = &v.Anonymous.Anonymous;
            match inner.vt {
                VT_UI1 => Some(inner.Anonymous.bVal as u32),
                _ => u32::try_from(v).ok(),
            }
        }
    }

    fn wmi() -> Option<IWbemServices> {
        // SAFETY: COM calls on this worker thread; every out-value is checked.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let loc: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok()?;
            let svc = loc.ConnectServer(&BSTR::from("ROOT\\WMI"), &BSTR::new(), &BSTR::new(), &BSTR::new(), 0, &BSTR::new(), None).ok()?;
            CoSetProxyBlanket(&svc, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, PCWSTR::null(), RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE).ok()?;
            Some(svc)
        }
    }

    /// First object of a WQL query.
    fn first(svc: &IWbemServices, query: &str) -> Option<IWbemClassObject> {
        // SAFETY: COM enumeration; the array slot is filled only when `got` is 1.
        unsafe {
            let e = svc.ExecQuery(&BSTR::from("WQL"), &BSTR::from(query), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None).ok()?;
            let mut row = [None];
            let mut got = 0u32;
            let _ = e.Next(WBEM_INFINITE, &mut row, &mut got);
            if got == 1 { row[0].take() } else { None }
        }
    }

    fn wmi_get() -> Option<u8> {
        let svc = wmi()?;
        let obj = first(&svc, "SELECT CurrentBrightness FROM WmiMonitorBrightness WHERE Active=TRUE")?;
        let mut v = VARIANT::default();
        // SAFETY: property read into an owned VARIANT.
        unsafe { obj.Get(windows::core::w!("CurrentBrightness"), 0, &mut v, None, None).ok()? };
        as_u32(&v).map(|n| n.min(100) as u8)
    }

    fn wmi_set(pct: u8) -> Option<()> {
        let svc = wmi()?;
        let inst = first(&svc, "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active=TRUE")?;
        // SAFETY: COM calls; the method signature comes from WMI itself.
        unsafe {
            let mut path = VARIANT::default();
            inst.Get(windows::core::w!("__PATH"), 0, &mut path, None, None).ok()?;
            let path = BSTR::try_from(&path).ok()?;
            let mut class: Option<IWbemClassObject> = None;
            svc.GetObject(&BSTR::from("WmiMonitorBrightnessMethods"), Default::default(), None, Some(&mut class), None).ok()?;
            let mut sig: Option<IWbemClassObject> = None;
            class?.GetMethod(windows::core::w!("WmiSetBrightness"), 0, &mut sig, std::ptr::null_mut()).ok()?;
            let args = sig?.SpawnInstance(0).ok()?;
            args.Put(windows::core::w!("Timeout"), 0, &variant(VT_I4, VARIANT_0_0_0 { lVal: 0 }), 0).ok()?;
            args.Put(windows::core::w!("Brightness"), 0, &variant(VT_UI1, VARIANT_0_0_0 { bVal: pct }), 0).ok()?;
            svc.ExecMethod(&path, &BSTR::from("WmiSetBrightness"), Default::default(), None, &args, None, None).ok()?;
        }
        Some(())
    }

    /// Run `f` on each physical monitor of the screen under the cursor (DDC/CI).
    fn with_ddc<T>(mut f: impl FnMut(&PHYSICAL_MONITOR) -> Option<T>) -> Option<T> {
        // SAFETY: monitor handles come from Windows and are destroyed before returning.
        unsafe {
            let mut pt = POINT::default();
            let _ = GetCursorPos(&mut pt);
            let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTOPRIMARY);
            let mut n = 0u32;
            GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut n).ok()?;
            if n == 0 {
                return None;
            }
            let mut mons = vec![PHYSICAL_MONITOR::default(); n as usize];
            GetPhysicalMonitorsFromHMONITOR(hmon, &mut mons).ok()?;
            let out = mons.iter().find_map(&mut f);
            let _ = DestroyPhysicalMonitors(&mons);
            out
        }
    }

    fn ddc_read(m: &PHYSICAL_MONITOR) -> Option<(u32, u32, u32)> {
        let (mut min, mut cur, mut max) = (0u32, 0u32, 0u32);
        // SAFETY: valid physical monitor handle; out-pointers are locals.
        (unsafe { GetMonitorBrightness(m.hPhysicalMonitor, &mut min, &mut cur, &mut max) } != 0).then_some((min, cur, max))
    }

    pub fn get() -> Option<u8> {
        wmi_get().or_else(|| with_ddc(|m| ddc_read(m).map(|(min, cur, max)| to_pct(cur, min, max))))
    }

    pub fn set(pct: u8) -> Result<u8, String> {
        if wmi_set(pct).is_some() {
            return Ok(wmi_get().unwrap_or(pct));
        }
        with_ddc(|m| {
            let (min, _, max) = ddc_read(m)?;
            // SAFETY: valid physical monitor handle.
            (unsafe { SetMonitorBrightness(m.hPhysicalMonitor, from_pct(pct, min, max)) } != 0).then_some(pct)
        })
        .ok_or_else(|| "This screen's brightness can't be changed from Windows.".to_string())
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn get() -> Option<u8> {
        None
    }
    pub fn set(_: u8) -> Result<u8, String> {
        Err("Not supported on this system.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::{from_pct, to_pct};

    #[test]
    fn ddc_ranges_map_to_percent_and_back() {
        assert_eq!(to_pct(50, 0, 100), 50);
        assert_eq!(to_pct(20, 10, 30), 50);
        assert_eq!(to_pct(5, 10, 30), 0);
        assert_eq!(to_pct(7, 7, 7), 0);
        assert_eq!(from_pct(50, 10, 30), 20);
        assert_eq!(from_pct(100, 0, 80), 80);
        for p in 0..=100u8 {
            assert_eq!(to_pct(from_pct(p, 0, 100), 0, 100), p);
        }
    }
}
