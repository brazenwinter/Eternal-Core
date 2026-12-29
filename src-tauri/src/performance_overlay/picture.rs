//! What the performance overlay looks like. The words are drawn once, when they change; the line of the graph is a strip
//! that slides under a fixed rectangle, by less than a pixel at a time (Andrea, 28 Dec: the graph has to be fluid, «in full
//! FPS»). Only numbers here, no window: the same picture is for the window over a game and for a game's own frame.
use super::{Level, GRAPH, PAUSE};
use crate::in_game::{frequency, sized, unit, write, Canvas, Font, Pixels, DARK};

/// The colour of the words and of the line, and how solid the background behind them is, out of 255.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Look { pub(crate) colour: u32, pub(crate) back: u32 }

/// Playhub's own measures, made for a monitor: from a sofa they are read a little larger.
const SOFA: f32 = 1.3;
/// The largest picture the library takes (in-game/in_game.h).
const TALLEST_INSIDE: f32 = 512.0;
/// The dark halo around the letters, at its strongest. A background at least this solid needs none.
const HALO: u32 = 215;
/// How far behind the clock the right edge is, in seconds. Windows hands the frames over about every 50 ms, and they are
/// collected as often: the line must be known before it comes in. Those the library only counts come later still.
const DELAY: f64 = 0.2;
const DELAY_COUNTED: f64 = 0.45;
/// How quickly the height follows a new slowest frame, in seconds: it must not jump.
const SETTLE: f64 = 0.25;

fn size(level: Level) -> (f32, f32) {
    match level { Level::Full => (288.0, 184.0), Level::Usage => (260.0, 136.0), Level::Graph => (240.0, 106.0), _ => (150.0, 50.0) }
}

/// Where each word is, and how large: as in Playhub.
const PLACES: [(f32, f32, f32); 7] = [(30.0, 12.0, 6.0), (12.0, 0.0, 22.0), (14.0, 12.0, 42.0), (14.0, 12.0, 108.0), (14.0, 140.0, 108.0), (13.0, 12.0, 139.0), (13.0, 12.0, 160.0)];

/// Where the line is in the picture, half its thickness, and how far its halo goes above and below.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Place { pub(crate) left: usize, pub(crate) top: usize, pub(crate) width: usize, pub(crate) height: usize, half: f32, soft: usize }

impl Place {
    /// The rectangle that changes when the line moves: left, top, right, bottom.
    pub(crate) fn whole(&self) -> (usize, usize, usize, usize) { (self.left, self.top - self.soft, self.left + self.width, self.top + self.height + self.soft) }
    /// As thick up and down as it is along: a single column flickered as it slid.
    fn thick(&self) -> usize { (2.0 * self.half).round().max(1.0) as usize }
    /// Columns before the first one seen: what reaches into it from there.
    fn lead(&self) -> usize { self.thick().max(self.soft) + 1 }
}

/// Everything but the line: how much of each pixel is letter, and how much halo.
pub(crate) struct Face { pub(crate) width: u32, pub(crate) height: u32, pub(crate) radius: u32, pub(crate) look: Look, pub(crate) graph: Option<Place>, ink: Vec<u8>, halo: Vec<u8> }

/// One pixel, its colours already multiplied by its opacity as Windows wants them. The letters keep their full strength
/// whatever the background: with none, only they and their halo are left.
#[inline(always)]
fn blend(ink: u32, halo: u32, look: Look) -> u32 {
    let behind = look.back.max(halo) * (255 - ink) / 255;
    let channel = |shift: u32| (((look.colour >> shift & 255) * ink + (DARK >> shift & 255) * behind) / 255) << shift;
    (ink + behind) << 24 | channel(16) | channel(8) | channel(0)
}

/// The sum of the `half` values on either side of each one, itself included.
fn around(from: &[u32], into: &mut [u32], half: usize) {
    let mut sum = from.iter().take(half).sum::<u32>();
    for (at, into) in into.iter_mut().enumerate() {
        sum += from.get(at + half).copied().unwrap_or(0);
        *into = sum;
        if at >= half { sum -= from[at - half]; }
    }
}

/// A soft edge around what is drawn: near it as dark as it gets, a few pixels away nothing.
fn soften(ink: &[u8], width: usize, height: usize, reach: usize) -> Vec<u8> {
    // Twice a plain average, along the rows and then along the columns: close enough to a round one.
    let half = reach.div_ceil(2).max(1);
    let side = 2 * half as u32 + 1;
    let mut out: Vec<u8> = Vec::with_capacity(ink.len());
    let (mut line, mut once, mut twice) = (vec![0u32; width], vec![0u32; width], vec![0u32; width]);
    for row in ink.chunks_exact(width) {
        for (to, from) in line.iter_mut().zip(row) { *to = u32::from(*from); }
        around(&line, &mut once, half);
        around(&once, &mut twice, half);
        out.extend(twice.iter().map(|sum| (sum / (side * side)) as u8));
    }
    let (mut line, mut once, mut twice) = (vec![0u32; height], vec![0u32; height], vec![0u32; height]);
    for x in 0..width {
        for (y, to) in line.iter_mut().enumerate() { *to = u32::from(out[y * width + x]); }
        around(&line, &mut once, half);
        around(&once, &mut twice, half);
        // Averaged over so many pixels a thin letter is faint: made strong again, and never more than the halo's own.
        for (y, sum) in twice.iter().enumerate() { out[y * width + x] = (sum * 4 / (side * side)).min(HALO) as u8; }
    }
    out
}

/// The picture of a level over a frame this tall. None when Windows gives no surface or no font.
pub(super) fn face(level: Level, parts: &[String], look: Look, frame: u32, inside: bool) -> Option<Face> {
    let (wide, tall) = size(level);
    let mut unit = unit(frame, 3.0) * SOFA;
    if inside { unit = unit.min(TALLEST_INSIDE / tall); }
    let canvas = Canvas::new(sized(wide, unit), (tall * unit).floor() as i32)?;
    canvas.pixels().fill(0);
    for (index, (text, (points, x, y))) in parts.iter().zip(PLACES).enumerate() {
        let font = Font::new("Segoe UI Semibold", sized(points, unit), 600)?;
        // The name of the frame rate is at the other end of its line.
        let x = if index == 1 { wide - 36.0 } else { x };
        let until = if index == 0 { wide - 40.0 } else if index == 3 { 136.0 } else { wide - 4.0 };
        write(&canvas, &font, text, 0xFF_FF_FF, (sized(x, unit), sized(y, unit)), (sized(until - x, unit), sized(points * 1.33, unit)));
    }
    let (soft, clear) = ((2.5 * unit).round().max(2.0) as usize, look.back < HALO);
    let graph = (level != Level::Fps).then(|| {
        let (left, right) = (sized(12.0, unit), sized(wide - 12.0, unit));
        Place { left: left as usize, top: sized(66.0, unit) as usize, width: (right - left).max(1) as usize, height: sized(30.0, unit) as usize,
            half: 0.75 * unit, soft: if clear { soft } else { 0 } }
    });
    let picture = canvas.finish((sized(10.0, unit) as u32).min(48));
    let ink: Vec<u8> = picture.data.iter().map(|pixel| (pixel >> 8) as u8).collect();
    let halo = if clear { soften(&ink, picture.width as usize, picture.height as usize, soft) } else { Vec::new() };
    Some(Face { width: picture.width, height: picture.height, radius: picture.radius, look, graph, ink, halo })
}

impl Face {
    /// All of it, without the line.
    pub(crate) fn paint(&self, to: &mut [u32]) {
        for (index, (to, ink)) in to.iter_mut().zip(&self.ink).enumerate() {
            *to = blend(u32::from(*ink), self.halo.get(index).copied().map_or(0, u32::from), self.look);
        }
    }
    /// For a game's own frame.
    pub(crate) fn pixels(&self) -> Pixels {
        let mut data = vec![0; self.ink.len()];
        self.paint(&mut data);
        Pixels { width: self.width, height: self.height, radius: self.radius, data }
    }
}

/// How long the frames took, in milliseconds, in pieces of time of `step` ticks: the longest of each piece, zero where
/// there was none. The pieces are the clock's own, the first is number `first`: a slow frame stays in the same ones for as
/// long as it is seen. Counted from the last frame, as at first, it changed shape at every step.
pub(super) fn times(stamps: &[i64], first: i64, step: f64, columns: usize) -> Vec<f32> {
    let unit = frequency() as f64;
    let mut at = stamps.partition_point(|stamp| (*stamp as f64) < first as f64 * step);
    (0..columns as i64).map(|column| {
        let until = (first + column + 1) as f64 * step;
        let mut longest = 0.0f64;
        // The one that is being made in this piece, also when it ends in a later one.
        while at < stamps.len() {
            let time = if at == 0 { 0.0 } else { (stamps[at] - stamps[at - 1]) as f64 / unit };
            if time < PAUSE { longest = longest.max(time); }
            if stamps[at] as f64 > until { break; }
            at += 1;
        }
        (longest * 1000.0) as f32
    }).collect()
}

/// Fifty frames a second at the top, and the scale grows for slower ones: never for a single long stop.
fn largest(times: &[f32]) -> f32 { times.iter().copied().fold(20.0f32, |most, time| most.max(time * 1.15)).min(115.0) }

/// The line of the graph, a little longer than what is seen of it.
pub(crate) struct Strip { pub(crate) place: Place, look: Look, step: f64, stamps: Vec<i64>, counted: bool, first: i64, times: Vec<f32>, ink: Vec<u8>, halo: Vec<u8>, scale: f32, drawn: f32, at: i64 }

impl Strip {
    pub(crate) fn new(place: Place, look: Look) -> Self {
        Self { place, look, step: GRAPH * frequency() as f64 / place.width as f64, stamps: Vec::new(), counted: false, first: 0, times: Vec::new(), ink: Vec::new(), halo: Vec::new(), scale: 0.0, drawn: 0.0, at: 0 }
    }
    /// The same line goes on under new words.
    pub(crate) fn fits(&self, face: &Face) -> bool { face.graph == Some(self.place) && face.look == self.look }

    pub(crate) fn frames(&mut self, stamps: &[i64], counted: bool) {
        self.stamps.clear();
        self.stamps.extend_from_slice(stamps);
        self.counted = counted;
        self.times.clear();
    }

    /// The line at this moment, over the words of `face`, in its rectangle of the whole picture.
    pub(crate) fn draw(&mut self, face: &Face, now: i64, to: &mut [u32]) {
        let (second, seen) = (frequency() as f64, self.place.width + 1);
        let delay = if self.counted { DELAY_COUNTED } else { DELAY };
        let left = (now as f64 - delay * second) / self.step - self.place.width as f64;
        let (first, part) = (left.floor() as i64, ((left - left.floor()) * 256.0) as u32);
        // A few columns before what is seen, and a quarter of a second after it: the strip is made again when frames come,
        // not each time it moves.
        let lead = self.place.lead();
        let columns = lead + seen + self.place.width / 20;
        let anew = self.times.is_empty() || first < self.first + lead as i64 || (first - self.first) as usize + seen > columns;
        if anew {
            self.first = first - lead as i64;
            self.times = times(&self.stamps, self.first, self.step, columns);
        }
        let from = (first - self.first) as usize;
        let target = largest(&self.times[from..from + seen]);
        let passed = (now - self.at) as f64 / second;
        self.at = now;
        self.scale = if self.scale == 0.0 || !(0.0..1.0).contains(&passed) || (target - self.scale).abs() < 0.05 { target }
            else { self.scale + (target - self.scale) * (1.0 - (-passed / SETTLE).exp()) as f32 };
        if anew || (self.scale - self.drawn).abs() > self.drawn * 0.003 { self.make(columns); }

        // Most of the rectangle has nothing on it.
        let empty = blend(0, 0, self.look);
        let (x, top, _, bottom) = self.place.whole();
        for (row, y) in (top..bottom).enumerate() {
            let at = y * face.width as usize + x;
            let (to, words) = (&mut to[at..][..self.place.width], &face.ink[at..][..self.place.width]);
            // Each pixel is between two columns: this is what makes it slide.
            let mix = |line: &[u8], x: usize| (u32::from(line[x]) * (256 - part) + u32::from(line[x + 1]) * part) >> 8;
            let ink = &self.ink[row * columns + from..][..seen];
            if self.halo.is_empty() {
                for x in 0..self.place.width {
                    to[x] = if ink[x] | ink[x + 1] | words[x] == 0 { empty } else { blend(mix(ink, x).max(u32::from(words[x])), 0, self.look) };
                }
            } else {
                let (halo, under) = (&self.halo[row * columns + from..][..seen], &face.halo[at..][..self.place.width]);
                for x in 0..self.place.width {
                    to[x] = if halo[x] | halo[x + 1] | under[x] | words[x] | ink[x] | ink[x + 1] == 0 { empty }
                        else { blend(mix(ink, x).max(u32::from(words[x])), mix(halo, x).max(u32::from(under[x])), self.look) };
                }
            }
        }
    }

    fn make(&mut self, columns: usize) {
        self.drawn = self.scale;
        let (half, floor) = (self.place.half, self.place.height as f32);
        let level = |time: f32| (floor - (time / self.scale).min(1.0) * floor).clamp(half, floor - half);
        let rows = self.place.height + 2 * self.place.soft;
        self.ink.clear();
        self.ink.resize(columns * rows, 0);
        let (height, soft, thick) = (self.place.height, self.place.soft, self.place.thick());
        let mut stroke = |across: std::ops::Range<usize>, from: f32, to: f32| for y in from.max(0.0) as usize..(to.ceil() as usize).min(height) {
            let strong = ((to.min(y as f32 + 1.0) - from.max(y as f32)).clamp(0.0, 1.0) * 255.0).round() as u8;
            for x in across.clone() { let pixel = &mut self.ink[(y + soft) * columns + x]; *pixel = strong.max(*pixel); }
        };
        let mut before = None::<f32>;
        for (x, time) in self.times.iter().enumerate() {
            // No frame in this piece: nothing is drawn, as if the line had been lifted.
            if *time <= 0.0 { before = None; continue; }
            let now = level(*time);
            let last = before.replace(now).unwrap_or(now);
            stroke(x..x + 1, now - half, now + half);
            // From where the last column was to where this one is: no step is left open.
            if (last - now).abs() > half {
                let from = x.saturating_sub(thick / 2);
                stroke(from..(from + thick).min(columns), last.min(now) - half, last.max(now) + half);
            }
        }
        self.halo = if self.place.soft > 0 { soften(&self.ink, columns, rows, self.place.soft) } else { Vec::new() };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steady(fps: f64, seconds: f64) -> Vec<i64> {
        (0..(fps * seconds) as i64).map(|index| 1_000_000_000 + (index as f64 * frequency() as f64 / fps) as i64).collect()
    }
    fn words() -> Vec<String> { ["60", "FPS", "16,7 ms"].map(str::to_owned).to_vec() }

    #[test]
    fn the_graph_has_a_time_for_every_column() {
        let stamps = steady(60.0, 10.0);
        let last = *stamps.last().unwrap();
        let graph = |now: i64, columns: usize| {
            let step = GRAPH * frequency() as f64 / columns as f64;
            times(&stamps, (now as f64 / step) as i64 - columns as i64, step, columns)
        };
        for columns in [1, 258, 2000] {
            let times = graph(last, columns);
            assert_eq!(times.len(), columns);
            assert!(times.iter().all(|time| (*time - 16.67).abs() < 0.1), "{columns}");
        }
        // A game that stopped three seconds ago leaves them empty at the right.
        let times = graph(last + 3 * frequency(), 100);
        assert!(times[..38].iter().all(|time| *time > 0.0) && times[42..].iter().all(|time| *time == 0.0));
        assert!(super::times(&[], 5, 1000.0, 100).iter().all(|time| *time == 0.0));
    }

    #[test]
    fn a_slow_frame_keeps_its_columns_while_the_graph_moves() {
        let mut stamps = steady(60.0, 6.0);
        for stamp in &mut stamps[201..] { *stamp += frequency() / 20; }
        let step = GRAPH * frequency() as f64 / 300.0;
        let first = (stamps[100] as f64 / step) as i64;
        let whole = times(&stamps, first, step, 200);
        for later in 1..40 { assert_eq!(times(&stamps, first + later, step, 100)[..], whole[later as usize..][..100], "{later}"); }
    }

    #[test]
    fn the_words_stay_whole_when_there_is_no_background() {
        let white = |back| Look { colour: 0xF5_F6_F8, back };
        assert_eq!((blend(255, 0, white(0)), blend(0, 0, white(0)), blend(0, 0, white(255))), (0xFF_F5_F6_F8, 0, 0xFF_00_00_00 | DARK));
        for back in [0, 1, 90, 214, 255] { for ink in 0..=255 { for halo in [0, 60, HALO] {
            let pixel = blend(ink, halo, white(back));
            // Windows takes no colour stronger than its opacity.
            assert!([16, 8, 0].iter().all(|shift| pixel >> shift & 255 <= pixel >> 24), "{back} {ink} {halo}");
        } } }
        let face = face(Level::Graph, &words(), white(0), 1080, false).unwrap();
        let data = face.pixels().data;
        assert!(data.contains(&0) && data.iter().any(|pixel| *pixel >> 24 == 255) && data.iter().any(|pixel| *pixel >> 24 > 100 && pixel & 255 < 40), "letters, their halo and nothing else");
    }

    #[test]
    fn the_line_changes_nothing_but_its_own_rectangle() {
        for back in [0, 128, 255] {
            let face = face(Level::Graph, &words(), Look { colour: 0xFF_E2_5B, back }, 2160, false).unwrap();
            let place = face.graph.unwrap();
            let mut strip = Strip::new(place, face.look);
            let stamps = steady(60.0, 10.0);
            strip.frames(&stamps, false);
            let mut data = face.pixels().data;
            let before = data.clone();
            let (left, top, right, bottom) = place.whole();
            for step in 0..60 { strip.draw(&face, *stamps.last().unwrap() + step * frequency() / 120, &mut data); }
            assert_ne!(before, data);
            for (index, (old, new)) in before.iter().zip(&data).enumerate() {
                let (x, y) = (index % face.width as usize, index / face.width as usize);
                assert!(old == new || (left..right).contains(&x) && (top..bottom).contains(&y), "{x} {y}");
            }
            assert!(strip.fits(&face));
        }
    }
}
