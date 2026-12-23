// Core 2.5.0 (2.4.0 tour, "screenshot/video indication is poor"): a screenshot's shutter, through the device sounds
// (sound.ts's cue, so Settings' interface sounds and their level apply): a short band of noise that snaps twice, like a
// shutter's two blades. Pure Web Audio; nothing is loaded.
import { cue } from "../../sound";

export const shutterSound = cue((c, out) => {
  const t = c.currentTime;
  const length = .16;
  const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * length), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const noise = c.createBufferSource();
  noise.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 3200;
  filter.Q.value = .9;
  const gain = c.createGain();
  gain.gain.setValueAtTime(.0001, t);
  gain.gain.linearRampToValueAtTime(.09, t + .002);
  gain.gain.exponentialRampToValueAtTime(.002, t + .04);
  gain.gain.linearRampToValueAtTime(.05, t + .05);
  gain.gain.exponentialRampToValueAtTime(.0001, t + length);
  noise.connect(filter).connect(gain).connect(out);
  noise.onended = () => { noise.disconnect(); filter.disconnect(); gain.disconnect(); };
  noise.start(t);
  noise.stop(t + length);
});
