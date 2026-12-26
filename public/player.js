// 播放引擎:Salamander 钢琴采样 + 音频时钟调度。声音、琴键、踏板都在同一个时钟上触发。

const SAMPLES = Object.fromEntries(
  ["A0", ...[1, 2, 3, 4, 5, 6, 7].flatMap((o) => [`C${o}`, `D#${o}`, `F#${o}`, `A${o}`]), "C8"].map((n) => [n, n.replace("#", "s") + ".mp3"])
);
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);

// 力度:谱面强弱为主;和弦里突出最高音,低音稍收,再加一点点人的不均匀
function velocitiesOf(notes) {
  const vel = new Float32Array(notes.length);
  for (let i = 0; i < notes.length; ) {
    let j = i, top = i;
    while (j < notes.length && notes[j].start - notes[i].start < 0.012) {
      if (notes[j].midi > notes[top].midi) top = j;
      j++;
    }
    for (let k = i; k < j; k++) {
      let v = 0.6 - Math.min(0.14, (j - i - 1) * 0.03);
      if (k === top) v += 0.16;
      if (notes[k].midi < 48) v -= 0.05;
      v += (Math.random() - 0.5) * 0.05;
      if (notes[k].vel) { // 演奏数据自带力度
        vel[k] = 0.16 + 0.8 * notes[k].vel;
        continue;
      }
      const dyn = notes[k].dyn || 1;
      vel[k] = Math.max(0.28 * Math.min(1, dyn), Math.min(0.96, v * dyn));
    }
    i = j;
  }
  return vel;
}

// 谱面标了踏板的地方,声音延续到抬起踏板;同一个音再次弹响时前一声让位
function soundLengths({ notes, pedals }) {
  const dur = Float64Array.from(notes, (n) => n.duration);
  if (!pedals || !pedals.length) return dur;
  const nextSame = new Map();
  let p = pedals.length - 1;
  for (const i of notes.map((_, k) => k).sort((a, b) => notes[b].start - notes[a].start)) {
    const n = notes[i], end = n.start + n.duration;
    while (p > 0 && pedals[p].start >= end) p--;
    let until = end;
    for (let q = p; q >= Math.max(0, p - 1); q--) {
      if (pedals[q].start < end - 0.01 && pedals[q].end > end) until = Math.max(until, Math.min(pedals[q].end, end + 6));
    }
    const next = nextSame.get(n.midi);
    if (next !== undefined && next > n.start + 0.05) until = Math.min(until, Math.max(end, next));
    dur[i] = until - n.start;
    nextSame.set(n.midi, n.start);
  }
  return dur;
}

export function createPlayer(keyboard, { onState = () => {}, onEnd = () => {}, leadIn = () => 0 } = {}) {
  const transport = Tone.Transport;
  let score = null; // { parsed, velocities, sounds, plan }
  let rate = 1;
  let lead = 0; // 从头播放时,第一个音之前空出的时间(秒,实际时间)
  let pedalHeld = false;

  const reverb = new Tone.Reverb({ decay: 2.6, preDelay: 0.022, wet: 0.28 });
  const sampler = new Tone.Sampler({ urls: SAMPLES, release: 1.2, baseUrl: "https://tonejs.github.io/audio/salamander/" });
  sampler.chain(new Tone.EQ3({ low: 1.5, mid: 0, high: -1.2, lowFrequency: 220, highFrequency: 4200 }), reverb, new Tone.Limiter(-1.5), Tone.Destination);
  const ready = async () => {
    await Tone.start();
    if (!sampler.loaded) await Tone.loaded();
  };

  function clear() {
    transport.stop();
    transport.cancel();
    transport.position = 0;
    Tone.Draw.cancel(0); // 丢掉还没执行的琴键动画,免得有键卡在按下状态
    sampler.releaseAll();
    keyboard.clearAll();
    if (keyboard.setSustain && !pedalHeld) keyboard.setSustain(false);
  }

  function schedule() {
    const { parsed, velocities, sounds, plan } = score;
    parsed.notes.forEach((n, i) => {
      const sound = Math.max(0.05, sounds[i] / rate);
      const start = plan ? plan.start[i] : n.start;
      const held = Math.max(0.05, Math.min(n.duration, plan ? plan.release[i] - start : Infinity) / rate);
      transport.schedule((time) => {
        sampler.triggerAttackRelease(n.name, sound, time, velocities[i]);
        Tone.Draw.schedule(() => {
          keyboard.highlight(n.midi, true);
          keyboard.flashLabel(n.midi);
        }, time);
        Tone.Draw.schedule(() => keyboard.highlight(n.midi, false), time + held);
      }, lead + start / rate);
    });
    if (keyboard.setSustain) {
      (parsed.pedals || []).forEach((p) => {
        [[p.start, true], [Math.max(p.start + 0.05, p.end - 0.04), false]].forEach(([t, on]) =>
          transport.schedule((time) => Tone.Draw.schedule(() => keyboard.setSustain(on), time), lead + t / rate)
        );
      });
    }
    transport.schedule((time) => Tone.Draw.schedule(() => {
      api.stop();
      onEnd();
    }, time), lead + parsed.totalDuration / rate + 1.2);
  }

  const held = new Set(), sustained = new Set();
  const api = {
    ready,
    get loaded() {
      return !!score;
    },
    get duration() {
      return score ? score.parsed.totalDuration : 0;
    },
    get state() {
      return transport.state;
    },
    get rate() {
      return rate;
    },
    /** 此刻听到的位置(秒,原速)。Transport.seconds 含约 0.1 s 的调度提前量,这里取扬声器此刻的时间 */
    time: () => Math.max(0, api.clock()),
    /** 同上,但第一个音响起之前是负数,给画面倒数用 */
    clock() {
      if (transport.state === "stopped") return 0;
      return (Math.max(0, transport.state === "started" ? transport.getSecondsAtTime(Tone.immediate()) : transport.seconds) - lead) * rate;
    },
    /** plan:双手计划,给出每个音实际击键和离键的时刻(没有手时为 null) */
    load(parsed, plan) {
      clear();
      score = { parsed, plan, velocities: velocitiesOf(parsed.notes), sounds: soundLengths(parsed) };
      onState("stopped");
    },
    async play(from = null) {
      if (!score) return;
      await ready();
      if (from === null && transport.state === "paused") transport.start();
      else {
        clear();
        const at = Math.max(0, Math.min(from || 0, score.parsed.totalDuration - 0.05));
        lead = at < 0.05 ? leadIn() : 0;
        schedule();
        transport.start(undefined, lead ? 0 : at / rate);
      }
      onState("started");
    },
    pause() {
      transport.pause();
      Tone.Draw.cancel(0);
      sampler.releaseAll();
      keyboard.clearAll();
      onState("paused");
    },
    stop() {
      clear();
      onState("stopped");
    },
    setRate(next) {
      rate = next;
    },
    setReverb: (on) => reverb.wet.rampTo(on ? 0.28 : 0, 0.3),

    // ---------- 自由弹奏 ----------
    noteOn(midi, velocity = 0.72) {
      Tone.start();
      if (!sampler.loaded) return;
      const name = noteName(midi);
      if (held.has(midi) || sustained.has(midi)) sampler.triggerRelease(name);
      sampler.triggerAttack(name, undefined, velocity);
      held.add(midi);
      sustained.delete(midi);
    },
    noteOff(midi) {
      held.delete(midi);
      if (!sampler.loaded) return;
      if (pedalHeld) sustained.add(midi);
      else sampler.triggerRelease(noteName(midi));
    },
    setPedal(on) {
      if (pedalHeld === on) return;
      pedalHeld = on;
      if (keyboard.setSustain) keyboard.setSustain(on);
      if (on) return;
      sustained.forEach((m) => held.has(m) || sampler.triggerRelease(noteName(m)));
      sustained.clear();
    },
  };
  return api;
}
