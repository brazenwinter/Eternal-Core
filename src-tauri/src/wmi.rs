//! Windows' device classes in `ROOT\WMI`: the built-in panel's brightness (system.rs) and Lenovo's power limits
//! (handheld_lenovo.rs). Called on worker threads, each joining COM for the call.

use windows::core::{w, BSTR, PCWSTR};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE,
    RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
};
use windows::Win32::System::Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE};
use windows::Win32::System::Variant::{VariantClear, VARENUM, VARIANT, VARIANT_0_0, VARIANT_0_0_0, VT_BSTR, VT_I4, VT_UI4};
use windows::Win32::System::Wmi::{
    IWbemClassObject, IWbemContext, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_GENERIC_FLAG_TYPE,
};

pub(crate) struct Com(bool);

impl Com {
    pub(crate) fn join() -> Self {
        Com(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

pub(crate) fn connect() -> windows::core::Result<IWbemServices> {
    unsafe {
        let locator: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
        let none = BSTR::new();
        let services = locator.ConnectServer(&BSTR::from(r"ROOT\WMI"), &none, &none, &none, 0, &none, None::<&IWbemContext>)?;
        CoSetProxyBlanket(&services, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, PCWSTR::null(), RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE)?;
        Ok(services)
    }
}

pub(crate) fn matching_row<T>(services: &IWbemServices, query: &str, mut read: impl FnMut(&IWbemClassObject) -> Option<T>) -> Option<T> {
    unsafe {
        let rows = services
            .ExecQuery(&BSTR::from("WQL"), &BSTR::from(query), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None::<&IWbemContext>)
            .ok()?;
        loop {
            let mut row = [None];
            let mut found = 0;
            // A stalled WMI service answers «nothing found» after two seconds instead of
            // holding the volume and Wi‑Fi readings that travel with this one.
            rows.Next(2000, &mut row, &mut found).ok().ok()?;
            if found == 0 { return None; }
            if let Some(value) = row[0].as_ref().and_then(&mut read) { return Some(value); }
        }
    }
}

pub(crate) fn property<T>(row: &IWbemClassObject, name: PCWSTR, read: impl FnOnce(&VARIANT_0_0) -> Option<T>) -> Option<T> {
    let mut value = VARIANT::default();
    unsafe {
        let parsed = row.Get(name, 0, &mut value, None, None).ok()
            .and_then(|()| read(&value.Anonymous.Anonymous));
        let _ = VariantClear(&mut value);
        parsed
    }
}

pub(crate) fn string_property(row: &IWbemClassObject, name: PCWSTR) -> Option<BSTR> {
    property(row, name, |value| (value.vt == VT_BSTR).then(|| unsafe { (*value.Anonymous.bstrVal).clone() }))
        .filter(|text| !text.is_empty())
}

/// A uint32, which WMI hands over as VT_I4.
pub(crate) fn number(row: &IWbemClassObject, name: PCWSTR) -> Option<u32> {
    property(row, name, |value| unsafe {
        if value.vt == VT_I4 { Some(value.Anonymous.lVal as u32) }
        else if value.vt == VT_UI4 { Some(value.Anonymous.ulVal) }
        else { None }
    })
}

pub(crate) fn variant(vt: VARENUM, set: impl FnOnce(&mut VARIANT_0_0_0)) -> VARIANT {
    let mut v = VARIANT::default();
    unsafe {
        let inner = &mut *v.Anonymous.Anonymous;
        inner.vt = vt;
        set(&mut inner.Anonymous);
    }
    v
}

/// Calls a method of the first instance of `class` with uint32 values. Returns the number it answers with under
/// `answer`, 0 for a method that has nothing to answer, None when Windows or the device refused.
pub(crate) fn call(services: &IWbemServices, class: &str, method: &str, input: &[(PCWSTR, u32)], answer: Option<PCWSTR>) -> Option<u32> {
    let path = matching_row(services, &format!("SELECT * FROM {class}"), |row| string_property(row, w!("__PATH")))?;
    let method = BSTR::from(method);
    unsafe {
        let mut object = None;
        services.GetObject(&BSTR::from(class), WBEM_GENERIC_FLAG_TYPE(0), None::<&IWbemContext>, Some(&mut object), None).ok()?;
        let mut signature = None;
        object?.GetMethod(&method, 0, &mut signature, std::ptr::null_mut()).ok()?;
        // A method that takes nothing has no signature to fill in.
        let params = match signature { Some(signature) => Some(signature.SpawnInstance(0).ok()?), None => None };
        if !input.is_empty() {
            let params = params.as_ref()?;
            for (name, value) in input {
                params.Put(*name, 0, &variant(VT_I4, |field| field.lVal = *value as i32), 0).ok()?;
            }
        }
        let mut out = None;
        services.ExecMethod(&path, &method, WBEM_GENERIC_FLAG_TYPE(0), None::<&IWbemContext>, params.as_ref(), Some(&mut out), None).ok()?;
        match answer { Some(name) => number(out.as_ref()?, name), None => Some(0) }
    }
}
