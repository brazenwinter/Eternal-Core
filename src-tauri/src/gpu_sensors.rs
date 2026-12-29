//! Temperature and memory of the graphics card, asked to Windows' own graphics kernel: one place for every maker,
//! no administrator permission and nothing installed. A card or a driver that has no sensor answers zero.

use windows_sys::Wdk::Graphics::Direct3D::{
    D3DKMTCloseAdapter, D3DKMTEnumAdapters2, D3DKMTQueryAdapterInfo, D3DKMT_ADAPTERINFO, D3DKMT_ADAPTER_PERFDATA,
    D3DKMT_CLOSEADAPTER, D3DKMT_ENUMADAPTERS2, D3DKMT_QUERYADAPTERINFO, D3DKMT_SEGMENTSIZEINFO,
    KMTQAITYPE_ADAPTERPERFDATA, KMTQAITYPE_GETSEGMENTSIZE, KMTQUERYADAPTERINFOTYPE,
};

const _: () = assert!(std::mem::size_of::<D3DKMT_ADAPTER_PERFDATA>() == 64);

pub(crate) struct Card {
    /// Degrees Celsius.
    pub(crate) temperature: Option<f32>,
    /// The card's own memory, in bytes.
    pub(crate) memory_total: u64,
    /// How much of it every program together uses now, when Windows counts it.
    pub(crate) memory_used: Option<u64>,
}

/// Every adapter Windows listed is closed again, whatever happened in between.
struct Adapters(Vec<D3DKMT_ADAPTERINFO>);
impl Drop for Adapters {
    fn drop(&mut self) {
        for adapter in &self.0 {
            unsafe { D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER { hAdapter: adapter.hAdapter }); }
        }
    }
}

fn adapters() -> Option<Adapters> {
    let mut list = D3DKMT_ENUMADAPTERS2::default();
    if unsafe { D3DKMTEnumAdapters2(&mut list) } != 0 || list.NumAdapters == 0 || list.NumAdapters > 64 { return None; }
    let mut found = vec![D3DKMT_ADAPTERINFO::default(); list.NumAdapters as usize];
    list.pAdapters = found.as_mut_ptr();
    if unsafe { D3DKMTEnumAdapters2(&mut list) } != 0 { return None; }
    found.truncate(list.NumAdapters as usize);
    Some(Adapters(found))
}

fn ask<T: Default>(adapter: u32, kind: KMTQUERYADAPTERINFOTYPE) -> Option<T> {
    let mut answer = T::default();
    let mut question = D3DKMT_QUERYADAPTERINFO {
        hAdapter: adapter, Type: kind, pPrivateDriverData: (&mut answer as *mut T).cast(),
        PrivateDriverDataSize: std::mem::size_of::<T>() as u32,
    };
    (unsafe { D3DKMTQueryAdapterInfo(&mut question) } == 0).then_some(answer)
}

/// On a PC with two, the card whose memory is in use now: a game may run on the smaller one. Then the bigger one.
/// `used` answers with the bytes in use on a card, named as Windows' counters name it.
pub(crate) fn main_card(used: impl Fn(&str) -> Option<u64>) -> Option<Card> {
    let adapters = adapters()?;
    let (adapter, memory_total, memory_used) = adapters.0.iter().filter_map(|adapter| {
        let total = ask::<D3DKMT_SEGMENTSIZEINFO>(adapter.hAdapter, KMTQAITYPE_GETSEGMENTSIZE)?.DedicatedVideoMemorySize;
        let luid = luid(adapter.AdapterLuid.HighPart, adapter.AdapterLuid.LowPart);
        let used = used(&luid);
        (total > 0).then_some((adapter, total, used))
    }).max_by_key(|(_, total, used)| (used.unwrap_or(0), *total))?;
    // A card nobody uses may be switched off to save battery: its sensor is not asked, or that could switch it on.
    let temperature = if memory_used == Some(0) { None } else {
        ask::<D3DKMT_ADAPTER_PERFDATA>(adapter.hAdapter, KMTQAITYPE_ADAPTERPERFDATA).and_then(|data| degrees(data.Temperature))
    };
    Some(Card { temperature, memory_total, memory_used })
}

/// Tenths of a degree. Zero means that nothing measures it; the rest of the range catches a driver that answers nonsense.
fn degrees(tenths: u32) -> Option<f32> {
    (10..=1500).contains(&tenths).then(|| tenths as f32 / 10.0)
}

fn luid(high: i32, low: u32) -> String { format!("luid_0x{:08X}_0x{low:08X}", high as u32) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_without_a_sensor_has_no_temperature() {
        assert_eq!(degrees(0), None);
        assert_eq!(degrees(615), Some(61.5));
        assert_eq!(degrees(u32::MAX), None);
    }

    #[test]
    fn a_card_is_named_as_windows_counters_name_it() {
        assert_eq!(luid(0, 0xC4CF), "luid_0x00000000_0x0000C4CF");
    }

    #[test]
    fn reading_the_card_changes_nothing_and_never_fails_hard() {
        if let Some(card) = main_card(|_| None) {
            assert!(card.memory_total > 0);
            assert!(card.temperature.is_none_or(|value| (1.0..=150.0).contains(&value)));
        }
    }
}
