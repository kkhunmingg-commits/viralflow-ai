import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

export async function probeBinary() {
  let binary = process.env.FFPROBE_BINARY;
  if (!binary) {
    try { binary = require('ffprobe-static').path; }
    catch { throw new Error('FFPROBE_REQUIRED_INSTALL_PROJECT_DEPENDENCIES'); }
  }
  try { await access(binary); }
  catch { throw new Error('FFPROBE_BINARY_UNAVAILABLE'); }
  return binary;
}

// Container signatures alone also accept empty/truncated files. Probe actual video streams.
export async function inspectVideo(path) {
  const binary = await probeBinary();
  let data;
  try {
    const result = await run(binary, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
      { timeout: 30_000, maxBuffer: 2_000_000, windowsHide: true });
    data = JSON.parse(result.stdout);
  } catch { throw new Error('MP4_PROBE_FAILED'); }
  const video = data.streams?.find(stream => stream.codec_type === 'video');
  const durationSeconds = Number(video?.duration ?? data.format?.duration);
  if (!video || !Number.isFinite(durationSeconds) || durationSeconds <= 0 || !(video.width > 0 && video.height > 0)) {
    throw new Error('MP4_VIDEO_STREAM_REQUIRED');
  }
  const rotation = Number(video.tags?.rotate ?? video.side_data_list?.find(item => item.rotation != null)?.rotation ?? 0);
  const rotated = Math.abs(rotation % 180) === 90;
  const width = rotated ? video.height : video.width, height = rotated ? video.width : video.height;
  if (Math.abs(width / height - 9 / 16) > .02) throw new Error('MP4_PORTRAIT_9_16_REQUIRED');
  return { width, height, durationSeconds, codec: video.codec_name,
    hasAudio: data.streams.some(stream => stream.codec_type === 'audio') };
}

/**
 * 20 Dec (Lucky: Vercel's free CPU was at 3 h of 4 h): ffmpeg on this computer. FFMPEG_BINARY, else the ffmpeg-static
 * package, which the worker installs next to itself (on D:) the first time a clip is cut here.
 */
export async function ffmpegBinary(installDir) {
  let binary = process.env.FFMPEG_BINARY;
  if (!binary) {
    try { binary = require('ffmpeg-static'); }
    catch {
      if (!installDir) throw new Error('FFMPEG_REQUIRED_INSTALL_PROJECT_DEPENDENCIES');
      // The private Node.js the installer set up has npm beside it; its cache stays in the install folder.
      const { dirname, join } = await import('node:path');
      const npm = join(dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm');
      await access(npm).catch(() => { throw new Error('FFMPEG_NPM_MISSING'); });
      await run(npm, ['install', 'ffmpeg-static@5.2.0', '--no-save', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'],
        { cwd: installDir, timeout: 10 * 60_000, windowsHide: true, shell: process.platform === 'win32',
          env: { ...process.env, npm_config_cache: join(dirname(dirname(process.execPath)), 'npm-cache') } });
      const fresh = createRequire(join(installDir, 'package.json'));
      binary = fresh('ffmpeg-static');
    }
  }
  try { await access(binary); }
  catch { throw new Error('FFMPEG_BINARY_UNAVAILABLE'); }
  return binary;
}

const CUT_WIDTH = 720, CUT_HEIGHT = 1280, CUT_FPS = 24;
/**
 * A product clip from its takes, the same cut the site makes (src/features/drama/media.ts assembleEpisode): 720x1280,
 * each take from `trimStartSeconds` up to `maxSeconds`, a short cross-dissolve (picture and sound), no subtitles.
 * `shots` = [{ path, durationSeconds, trimStartSeconds, maxSeconds, hasAudio }]. Returns the total length in seconds.
 */
export function cutArgs(shots, transitionSeconds, out) {
  if (!shots.length) throw new Error('NO_SHOTS');
  const starts = shots.map(s => Math.max(0, Math.min(2, s.trimStartSeconds ?? 0)));
  const durations = shots.map((s, i) => Math.max(1, Math.min(10, s.durationSeconds || 8, s.maxSeconds ?? 10) - starts[i]));
  const fade = shots.length > 1 ? Math.max(0, Math.min(transitionSeconds ?? 0, Math.min(...durations) / 3)) : 0;
  const shown = durations.map((d, i) => i < durations.length - 1 ? d - fade : d);
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'], chains = [];
  shots.forEach((shot, i) => {
    args.push('-i', shot.path);
    chains.push(`[${i}:v]scale=${CUT_WIDTH}:${CUT_HEIGHT}:force_original_aspect_ratio=increase,crop=${CUT_WIDTH}:${CUT_HEIGHT},fps=${CUT_FPS},setsar=1,format=yuv420p,trim=start=${starts[i]}:duration=${durations[i]},setpts=PTS-STARTPTS,fps=${CUT_FPS}[v${i}]`);
    chains.push(shot.hasAudio
      ? `[${i}:a]aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo,atrim=start=${starts[i]}:duration=${durations[i]},asetpts=PTS-STARTPTS,apad=whole_dur=${durations[i]}[a${i}]`
      : `aevalsrc=0:c=stereo:s=48000:d=${durations[i]}[a${i}]`);
  });
  const total = shown.reduce((sum, d) => sum + d, 0);
  const joins = [];
  if (fade > 0) {
    let video = 'v0', audio = 'a0', offset = 0;
    for (let i = 1; i < shots.length; i++) {
      offset += shown[i - 1];
      const v = i === shots.length - 1 ? 'cv' : `xv${i}`, a = i === shots.length - 1 ? 'ca' : `xa${i}`;
      joins.push(`[${video}][v${i}]xfade=transition=fade:duration=${fade.toFixed(3)}:offset=${offset.toFixed(3)}[${v}]`);
      joins.push(`[${audio}][a${i}]acrossfade=d=${fade.toFixed(3)}:c1=tri:c2=tri[${a}]`);
      video = v; audio = a;
    }
  } else joins.push(`${shots.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${shots.length}:v=1:a=1[cv][ca]`);
  args.push('-filter_complex', [...chains, ...joins, '[cv]format=yuv420p[v]'].join(';'), '-map', '[v]', '-map', '[ca]', '-t', total.toFixed(3), '-r', String(CUT_FPS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', out);
  return { args, total: Math.round(total * 1000) / 1000 };
}
export async function cutProductClip(binary, shots, transitionSeconds, out) {
  const { args, total } = cutArgs(shots, transitionSeconds, out);
  await run(binary, args, { timeout: 10 * 60_000, maxBuffer: 4_000_000, windowsHide: true });
  return total;
}

/** 29 Dec: one picture with a frame of every second of the clip (six across), so a check never downloads the clip itself. */
export const sheetArgs = (clip, seconds, out) => ['-y', '-loglevel', 'error', '-i', clip, '-an',
  '-vf', `fps=1,scale=240:-2,tile=6x${Math.max(1, Math.ceil(Math.ceil(seconds) / 6))}`, '-frames:v', '1', '-q:v', '5', out];
export async function clipSheet(binary, clip, seconds, out) {
  await run(binary, sheetArgs(clip, seconds, out), { timeout: 120_000, windowsHide: true });
  return out;
}

/**
 * 30 Dec (the phone's sheet showed one frame ten times, the shop's poster): whether a clip's frames, one a second, really
 * change. Each is read as a 16x16 grey square; the clip moves when some second differs from the first by more than a
 * little on average. A clip that never moves gets no sheet, so a check can never compare the photo with itself.
 */
export const stillArgs = clip => ['-loglevel', 'error', '-i', clip, '-an', '-vf', 'fps=1,scale=16:16,format=gray', '-f', 'rawvideo', 'pipe:1'];
export function framesMove(raw, size = 256, threshold = 6) {
  const frames = Math.floor(raw.length / size);
  if (frames < 2) return false;
  for (let f = 1; f < frames; f++) {
    let diff = 0;
    for (let i = 0; i < size; i++) diff += Math.abs(raw[f * size + i] - raw[i]);
    if (diff / size > threshold) return true;
  }
  return false;
}
export async function clipMoves(binary, clip) {
  const { stdout } = await run(binary, stillArgs(clip), { timeout: 120_000, windowsHide: true, encoding: 'buffer', maxBuffer: 2_000_000 });
  return framesMove(stdout);
}
