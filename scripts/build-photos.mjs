// Turns each event's photos into web-sized images and writes the manifest the
// site reads (src/data/photos.json). Every photo in an event's source folder is
// included: the ones listed in scripts/photo-picks.json come first (first =
// cover), then the rest by filename. List a filename under "skip" to leave it out.
//
// Usage: npm run photos:build      (macOS: uses `sips` to read iPhone HEICs)
//
// Output (gitignored):  public/media/<event>/<hash>-<width>.{avif,webp}
//                       public/media/loader/<hash>-240.webp
//                       public/media/videos/<hash>-540.{mp4,webp}   (needs ffmpeg)
// Output (committed):   src/data/photos.json
// Filenames include a hash of the original file, so they never change and can
// be cached forever. Then run `npm run photos:upload` to push them to R2.

import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, cpus } from 'node:os';
import { join } from 'node:path';

const run = promisify(execFile);
const MEDIA = 'media/bake_nights';
const OUT = 'public/media';
const MANIFEST = 'src/data/photos.json';
const WIDTHS = [480, 960, 1600];
const LOADER_SIZE = 240;
const CACHE = join(tmpdir(), 'bakingbad-photo-cache');

const picks = JSON.parse(readFileSync('scripts/photo-picks.json', 'utf8'));
mkdirSync(CACHE, { recursive: true });

// Already-built photos are reused, so a rerun only processes new ones.
const before = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : { events: {} };
const known = new Map([...Object.values(before.events).flat(), ...Object.values(before.covers ?? {})].map((p) => [p.id, p]));
const IMAGE = /\.(heic|jpe?g|png)$/i;
const VIDEO = /\.(mov|mp4)$/i;
const byName = new Intl.Collator('en', { numeric: true }).compare;

const hashOf = (file) => createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 12);

// HEIC → full-size JPEG (sharp can't decode iPhone HEVC images). Callers delete
// the temporary JPEG when done; hundreds of them would fill the disk.
async function decoded(src, hash) {
  if (VIDEO.test(src)) {
    // a video picked as a cover: use its first frame
    const jpg = join(CACHE, `${hash}-${randomUUID()}.jpg`);
    await run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-frames:v', '1', '-q:v', '2', jpg]);
    return jpg;
  }
  if (!/\.heic$/i.test(src)) return src;
  // unique name: the same photo saved twice may be decoding at the same time
  const jpg = join(CACHE, `${hash}-${randomUUID()}.jpg`);
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', src, '--out', jpg]);
  return jpg;
}

async function upright(src, hash) {
  const input = await decoded(src, hash);
  // Auto-rotate from EXIF once, then reuse the upright buffer.
  const out = await sharp(input).rotate().jpeg({ quality: 95 }).toBuffer({ resolveWithObject: true });
  if (input !== src) rmSync(input, { force: true });
  return out;
}

async function processPhoto(event, source, file) {
  const src = join(MEDIA, source, file);
  if (!existsSync(src)) throw new Error(`Missing ${src} (listed in photo-picks.json)`);
  const hash = hashOf(src);
  const id = `${event}/${hash}`;
  const built = (widths) => widths.every((w) => ['avif', 'webp'].every((ext) => existsSync(join(OUT, event, `${hash}-${w}.${ext}`))));
  const old = known.get(id);
  if (old && built(old.widths)) return old;

  const { data, info } = await upright(src, hash);
  const { width, height } = info;
  const widths = WIDTHS.filter((w) => w < width).concat(width < WIDTHS.at(-1) ? [width] : []).slice(0, WIDTHS.length);
  mkdirSync(join(OUT, event), { recursive: true });

  for (const w of widths) {
    const base = join(OUT, event, `${hash}-${w}`);
    if (!existsSync(`${base}.avif`)) await sharp(data).resize({ width: w }).avif({ quality: 52, effort: 5 }).toFile(`${base}.avif`);
    if (!existsSync(`${base}.webp`)) await sharp(data).resize({ width: w }).webp({ quality: 78 }).toFile(`${base}.webp`);
  }

  // Average color, softened toward cream, used as the placeholder while the image loads.
  const { channels } = await sharp(data).resize(64).stats();
  const color = '#' + channels.slice(0, 3).map((c) => Math.round(c.mean * 0.7 + 250 * 0.3).toString(16).padStart(2, '0')).join('');
  return { id, w: width, h: height, color, widths };
}

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (i < items.length) {
        const k = i++;
        results[k] = await fn(items[k]);
      }
    }),
  );
  return results;
}

const jobs = Object.entries(picks.events).flatMap(([event, { source, photos, skip = [] }]) => {
  const rest = readdirSync(join(MEDIA, source))
    .filter((f) => IMAGE.test(f) && !photos.includes(f) && !skip.includes(f))
    .sort(byName);
  return [...photos, ...rest].map((file) => ({ event, source, file }));
});
console.log(`Processing ${jobs.length} photos…`);
const done = await pool(jobs, Math.min(6, Math.max(2, cpus().length - 2)), async (job) => {
  const r = await processPhoto(job.event, job.source, job.file);
  process.stdout.write('.');
  return { ...job, ...r };
});
process.stdout.write('\n');

const events = {};
for (const p of done) {
  const list = (events[p.event] ??= []);
  if (list.some((q) => q.id === p.id)) continue; // the same file saved twice
  list.push({ id: p.id, w: p.w, h: p.h, color: p.color, widths: p.widths });
}

// Cropped covers ("coverCrop": [left, top, width, height] as fractions): a
// separate image used wherever the night's cover is shown.
const covers = {};
for (const [event, { source, photos, coverCrop }] of Object.entries(picks.events)) {
  if (!coverCrop) continue;
  const [l, t, w, h] = coverCrop;
  const src = join(MEDIA, source, photos[0]);
  const hash = createHash('sha1').update(readFileSync(src)).update(coverCrop.join()).digest('hex').slice(0, 12);
  const id = `${event}/${hash}`;
  const old = known.get(id);
  const built = old?.widths.every((x) => ['avif', 'webp'].every((ext) => existsSync(join(OUT, event, `${hash}-${x}.${ext}`))));
  if (old && built) {
    covers[event] = old;
    continue;
  }
  const { data, info } = await upright(src, hash);
  const box = { left: Math.round(l * info.width), top: Math.round(t * info.height), width: Math.round(w * info.width), height: Math.round(h * info.height) };
  const cropped = await sharp(data).extract(box).toBuffer();
  const widths = WIDTHS.filter((x) => x < box.width).concat(box.width < WIDTHS.at(-1) ? [box.width] : []).slice(0, WIDTHS.length);
  for (const x of widths) {
    const base = join(OUT, event, `${hash}-${x}`);
    await sharp(cropped).resize({ width: x }).avif({ quality: 52, effort: 5 }).toFile(`${base}.avif`);
    await sharp(cropped).resize({ width: x }).webp({ quality: 78 }).toFile(`${base}.webp`);
  }
  const { channels } = await sharp(cropped).resize(64).stats();
  const color = '#' + channels.slice(0, 3).map((c) => Math.round(c.mean * 0.7 + 250 * 0.3).toString(16).padStart(2, '0')).join('');
  covers[event] = { id, w: box.width, h: box.height, color, widths };
}

// Home page Collabs carousel: optional different photo per event ("homeCover").
const homeCovers = {};
for (const [event, { homeCover }] of Object.entries(picks.events)) {
  if (!homeCover) continue;
  const p = done.find((d) => d.event === event && d.file === homeCover);
  if (!p) throw new Error(`homeCover ${homeCover} for ${event} isn't one of its photos`);
  homeCovers[event] = p.id;
}

// Loader frames: small square crops of chosen covers.
mkdirSync(join(OUT, 'loader'), { recursive: true });
const loader = [];
for (const { event, photo } of picks.loader) {
  const p = done.find((d) => d.event === event && d.file === photo);
  if (!p) throw new Error(`Loader photo ${event}/${photo} must also be in that event's photos`);
  const hash = p.id.split('/')[1];
  const file = join(OUT, 'loader', `${hash}-${LOADER_SIZE}.webp`);
  if (!existsSync(file)) {
    const { data } = await upright(join(MEDIA, p.source, p.file), hash);
    await sharp(data).resize(LOADER_SIZE, LOADER_SIZE, { fit: 'cover', position: 'attention' }).webp({ quality: 72 }).toFile(file);
  }
  loader.push({ src: `/media/loader/${hash}-${LOADER_SIZE}.webp`, color: p.color });
}

// Video loops: short, muted, vertical 9:16 clips (H.264 MP4 + a poster).
// Needs ffmpeg. The hash covers the source file and the chosen segment.
const VIDEO_W = 540;
const VIDEO_H = 960;
mkdirSync(join(OUT, 'videos'), { recursive: true });
const videos = [];
for (const v of picks.videos ?? []) {
  const { source } = picks.events[v.event] ?? {};
  if (!source) throw new Error(`Video event ${v.event} must also be listed under events`);
  const src = join(MEDIA, source, v.file);
  if (!existsSync(src)) throw new Error(`Missing ${src} (listed in photo-picks.json → videos)`);
  const hash = createHash('sha1').update(readFileSync(src)).update(`${v.start}:${v.duration}`).digest('hex').slice(0, 12);
  const base = join(OUT, 'videos', `${hash}-${VIDEO_W}`);
  const crop = `scale=${VIDEO_W}:${VIDEO_H}:force_original_aspect_ratio=increase,crop=${VIDEO_W}:${VIDEO_H}`;
  if (!existsSync(`${base}.mp4`)) {
    await run('ffmpeg', [
      '-v', 'error', '-y', '-ss', String(v.start), '-t', String(v.duration), '-i', src,
      '-vf', `${crop},fps=30`, '-an',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', `${base}.mp4`,
    ]);
  }
  if (!existsSync(`${base}.webp`)) {
    const jpg = join(CACHE, `${hash}-poster.jpg`);
    await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(v.start + 0.2), '-i', src, '-frames:v', '1', '-vf', crop, jpg]);
    await sharp(jpg).webp({ quality: 72 }).toFile(`${base}.webp`);
  }
  videos.push({
    event: v.event,
    label: v.label,
    src: `/media/videos/${hash}-${VIDEO_W}.mp4`,
    poster: `/media/videos/${hash}-${VIDEO_W}.webp`,
    w: VIDEO_W,
    h: VIDEO_H,
  });
  process.stdout.write('v');
}
if (videos.length) process.stdout.write('\n');

// One photo per line, so the file stays readable in diffs.
const lines = (list) => list.map((x) => `      ${JSON.stringify(x)}`).join(',\n');
const eventsJson = Object.entries(events).map(([id, list]) => `    ${JSON.stringify(id)}: [\n${lines(list)}\n    ]`).join(',\n');
const coversJson = Object.entries(covers).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
const homeJson = Object.entries(homeCovers).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
writeFileSync(MANIFEST, `{\n  "events": {\n${eventsJson}\n  },\n  "covers": {\n${coversJson}\n  },\n  "homeCovers": {\n${homeJson}\n  },\n  "loader": [\n${lines(loader)}\n  ],\n  "videos": [\n${lines(videos)}\n  ]\n}\n`);
console.log(
  `Wrote ${MANIFEST}: ${Object.values(events).flat().length} photos across ${Object.keys(events).length} events, ${loader.length} loader frames, ${videos.length} videos.`,
);
