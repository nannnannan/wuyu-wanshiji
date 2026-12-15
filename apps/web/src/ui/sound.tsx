import { useCallback, useEffect, useRef, useState } from 'react';
import { Music2, Play, Square } from 'lucide-react';
import { Panel } from './controls.tsx';
import { recall, remember } from './format.ts';

type Mix = { strings: number; breeze: number; chime: number };
const defaultMix: Mix = { strings: 42, breeze: 16, chime: 35 };
const ranges: Array<[keyof Mix, string]> = [['strings','弦乐'], ['breeze','风声'], ['chime','玉简与落印']];
const valid = (value: unknown): value is Mix => ranges.every(([key]) => {
  const n = (value as Partial<Mix> | null)?.[key];
  return typeof n === 'number' && n >= 0 && n <= 100;
});

// Original pentatonic phrases. Rest lengths and register vary by scene.
const music = [
  [0, 4, 7, 9, 7, 4, 2, -3, 2, 4, 7, 4, 2, 0],
  [0, 2, 4, 9, 12, 9, 7, 4, 7, 9, 7, 2, 4, 0],
  [7, 4, 2, 0, -3, 0, 2, 4, 9, 7, 4, 2, 0, -5],
  [0, -5, 2, 4, 7, 12, 9, 7, 4, 9, 4, 2, -3, 0],
] as const;
const beats = [2, 1, 1, 3, 1, 1, 4, 2, 1, 2, 1, 1, 2, 5];
const tonic: Record<string, number> = { dongcang: 196, xihuang: 174.61, nanman: 220, beihai: 164.81, zhongtian:246.94 };
type Ambience = {dusk:boolean; danger:boolean};

function ensemble() {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  const strings = ctx.createGain();
  const chime = ctx.createGain();
  const breeze = ctx.createGain();
  strings.connect(master);
  chime.connect(master);
  breeze.connect(master);
  master.connect(ctx.destination);
  master.gain.value = .62;

  // A short soft echo makes the space audible without a downloaded audio track.
  const echo = ctx.createDelay();
  const decay = ctx.createGain();
  echo.delayTime.value = .34;
  decay.gain.value = .19;
  strings.connect(echo);
  echo.connect(decay);
  decay.connect(master);
  decay.connect(echo);
  const wave = ctx.createBuffer(1, ctx.sampleRate * 6, ctx.sampleRate);
  const samples = wave.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const wind = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  wind.buffer = wave;
  wind.loop = true;
  filter.type = 'lowpass';
  filter.frequency.value = 580;
  filter.Q.value = .25;
  wind.connect(filter);
  filter.connect(breeze);
  wind.start();

  function pluck(target: GainNode, freq: number, time: number, strength: number, length: number) {
    [1, 2.001, 3.004, 4.009, 6.02].forEach((ratio, i) => {
      const voice = ctx.createOscillator();
      const envelope = ctx.createGain();
      const end = time + length / (1 + i * .7);
      voice.frequency.setValueAtTime(freq * ratio * 1.007, time);
      voice.frequency.exponentialRampToValueAtTime(freq * ratio, time + .07);
      envelope.gain.setValueAtTime(.00001, time);
      envelope.gain.exponentialRampToValueAtTime(strength / (1 + i * i * .95), time + .012);
      envelope.gain.exponentialRampToValueAtTime(.00001, end);
      voice.connect(envelope);
      envelope.connect(target);
      voice.start(time);
      voice.stop(end + .04);
    });
  }

  let base = 196;
  let offset = 0;
  let dusk=false, danger=false;
  let index = 0;
  let next = 0;
  const timer = window.setInterval(() => {
    if (ctx.state !== 'running' || ctx.currentTime + .16 < next) return;
    const t = Math.max(next, ctx.currentTime + .01);
    const n = index % 14;
    const phrase = music[(Math.floor(index / 14) + offset) % 4]!;
    const pitch = phrase[n]!;
    const frequency = base * 2 ** ((danger && (pitch===4 || pitch===9) ? pitch-1:pitch) / 12);
    if (n % 7 === 0) pluck(strings, base / 2, t, .21, 5.1);
    if (!dusk && (n === 5 || n === 11)) pluck(strings, frequency * 1.125, t, .085, 1.1);
    if (danger && n%7===3) pluck(strings,base*.75,t,.095,3.4);
    const strength=(n % 3 === 0 ? .19 : .145) * (dusk ? .78 : 1);
    pluck(strings,frequency,t+.085,strength,dusk ? 4.2 : 3.7);
    filter.frequency.setTargetAtTime((dusk?240:350) + 310 * (1 + Math.sin(index * .71)), t, 1.8);
    index++;
    next = t + beats[n]! * (.42 + offset * .022) * (danger ? .93 : dusk ? 1.18 : 1);
  }, 90);

  return {
    ctx,
    mix(mix: Mix) {
      strings.gain.setTargetAtTime(mix.strings / 100, ctx.currentTime, .07);
      breeze.gain.setTargetAtTime(mix.breeze / 120, ctx.currentTime, .07);
      chime.gain.setTargetAtTime(mix.chime / 100, ctx.currentTime, .07);
    },
    scene(region: string, season: number) { base = tonic[region] ?? 196; offset = season; },
    ambience(value:Ambience){ dusk=value.dusk;danger=value.danger; },
    accent() {
      pluck(chime, 784, ctx.currentTime, .1, 1.6);
      pluck(chime, 1174.66, ctx.currentTime + .13, .08, 2.2);
    },
    close() { window.clearInterval(timer); void ctx.close(); },
  };
}

export function useSound(region: string, season: number) {
  const [mix, setMix] = useState(() => recall('mix', defaultMix, valid));
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const band = useRef<ReturnType<typeof ensemble> | null>(null);
  const tone=useRef<Ambience>({dusk:false,danger:false});
  const ambience=useCallback((value:Ambience)=>{
    tone.current=value;
    band.current?.ambience(value);
  },[]);
  useEffect(() => () => { band.current?.close(); band.current = null; }, []);
  useEffect(() => { band.current?.scene(region, season); }, [region, season]);
  useEffect(() => {
    function visible() {
      const context = band.current?.ctx;
      if (!context || !playing) return;
      void (document.hidden ? context.suspend() : context.resume()).catch(()=>{
        setError('乐音已暂停，请重新开启。');
        setPlaying(false);
      });
    }
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [playing]);
  async function toggle() {
    setError('');
    try {
      if (playing) {
        await band.current?.ctx.suspend();
        setPlaying(false);
      } else {
        const player = band.current ??= ensemble();
        player.mix(mix);
        player.scene(region, season);
        player.ambience(tone.current);
        await player.ctx.resume();
        setPlaying(true);
      }
    } catch { setError('当前浏览器无法播放声音，请检查音频权限。'); }
  }
  function adjust(key: keyof Mix, volume: number) {
    const next = { ...mix, [key]: volume };
    setMix(next);
    remember('mix', next);
    band.current?.mix(next);
  }
  return { playing, toggle, mix, adjust, error, ambience, accent: () => { if (playing) band.current?.accent(); } };
}

export type Sound = ReturnType<typeof useSound>;

export function SoundPanel({ sound, close }: { sound: Sound; close: () => void }) {
  return <Panel title="乐音" icon={<Music2/>} width={440} close={close}>
    <div className="sound-panel">
      <button className="primary" onClick={() => void sound.toggle()}>
        {sound.playing ? <Square size={16}/> : <Play size={16}/>}
        {sound.playing ? '暂停乐音' : '开启乐音'}
      </button>
      {ranges.map(([key, label]) => <label key={key}>
        <span>{label}</span>
        <input type="range" min="0" max="100" aria-label={label} value={sound.mix[key]}
          onChange={e => sound.adjust(key, e.target.valueAsNumber)} />
        <output>{sound.mix[key]}</output>
      </label>)}
      {sound.error && <p role="alert">{sound.error}</p>}
      <p className="muted">弦音随地域与四季而变。入夜后曲速放缓，风波蔓延时转入低音。切到别的页面时暂停。</p>
    </div>
  </Panel>;
}
