import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { inspectVideo } from './media.mjs';
import { assertContained } from './core.mjs';

const require = createRequire(import.meta.url);
const run = promisify(execFile);
const testRoot = resolve(fileURLToPath(new URL('../../.runtime/tmp/', import.meta.url)));
if (process.platform === 'win32' && !/^D:\\/i.test(testRoot)) throw new Error('TEST_WORKSPACE_MUST_BE_ON_D');
let dir;
before(async () => {
  await mkdir(testRoot, { recursive: true });
  dir = await mkdtemp(join(testRoot, 'flow-media-test-'));
  const ffmpeg = require('ffmpeg-static');
  // Synthetic local media checks only; these are not Google-generation acceptance tests.
  for (const [name, size] of [['portrait', '90x160'], ['landscape', '160x90']]) {
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=black:s=${size}:d=1`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, name + '.mp4')], { windowsHide: true });
  }
  const fake = Buffer.alloc(100); fake.write('ftyp', 4, 'ascii');
  await writeFile(join(dir, 'header-only.mp4'), fake);
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
    '-t', '1', '-c:a', 'aac', join(dir, 'audio-only.mp4')], { windowsHide: true });
});
after(async () => { if (dir) await rm(assertContained(testRoot, dir), { recursive: true, force: true }); });

test('probes a real portrait video stream and records its metadata', async () => {
  const media = await inspectVideo(join(dir, 'portrait.mp4'));
  assert.equal(media.width, 90); assert.equal(media.height, 160);
  assert.ok(media.durationSeconds > 0); assert.equal(media.hasAudio, false);
});
test('rejects an ftyp header without a playable container', async () => {
  await assert.rejects(inspectVideo(join(dir, 'header-only.mp4')), /MP4_PROBE_FAILED/);
});
test('holds a landscape result for correction instead of importing it as portrait', async () => {
  await assert.rejects(inspectVideo(join(dir, 'landscape.mp4')), /MP4_PORTRAIT_9_16_REQUIRED/);
});
test('rejects an audio-only MP4', async () => {
  await assert.rejects(inspectVideo(join(dir, 'audio-only.mp4')), /MP4_VIDEO_STREAM_REQUIRED/);
});

test('20 Dec: the computer cuts a product clip like the site (trim, 7 s cut, 0.25 s dissolve)', async () => {
  const { cutArgs } = await import('./media.mjs');
  const shots = [0, 1, 2].map(i => ({ path: `s${i}.mp4`, durationSeconds: 8, trimStartSeconds: 0.75, ...(i < 2 ? { maxSeconds: 7 } : {}), hasAudio: i !== 1 }));
  const { args, total } = cutArgs(shots, 0.25, 'out.mp4');
  // 6.25 - 0.25 + 6.25 - 0.25 + 7.25
  assert.equal(total, 19.25);
  const filter = args[args.indexOf('-filter_complex') + 1];
  assert.match(filter, /xfade=transition=fade:duration=0\.250/);
  assert.match(filter, /aevalsrc=0/); // the take without sound gets silence
  assert.equal(args.at(-1), 'out.mp4');
});

test("29 Dec: the sheet has a place for every second, six across", async () => {
  const { sheetArgs } = await import("./media.mjs");
  assert.ok(sheetArgs("a.mp4", 15.4, "s.jpg").includes("fps=1,scale=240:-2,tile=6x3"));
  assert.ok(sheetArgs("a.mp4", 60.3, "s.jpg").includes("fps=1,scale=240:-2,tile=6x11"));
});

test("30 Dec: a clip whose frames never change has no sheet", async () => {
  const { framesMove, stillArgs } = await import("./media.mjs");
  const still = Buffer.alloc(256 * 10, 120);
  assert.equal(framesMove(still), false);
  const moving = Buffer.from(still); for (let i = 256 * 5; i < 256 * 6; i++) moving[i] = 200;
  assert.equal(framesMove(moving), true);
  assert.equal(framesMove(Buffer.alloc(256, 1)), false); // one frame only
  assert.ok(stillArgs("c.mp4").join(" ").includes("fps=1,scale=16:16,format=gray"));
});
