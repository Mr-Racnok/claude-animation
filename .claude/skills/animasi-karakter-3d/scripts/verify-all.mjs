// Cek otomatis satu perintah: jalankan semua klip animasi, validasi JSON + report + loop + preview, keluarkan LULUS / GAGAL.
// Pakai:
//   node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs           (jalankan ulang semua generator + cek)
//   node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs --fast    (cek cepat klip & report yang sudah ada)
//   node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs --render  (regen + render ulang semua preview-*.png)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = new Set(process.argv.slice(2));
const fast = args.has('--fast');
const doRender = args.has('--render');
const scriptDir = dirname(fileURLToPath(import.meta.url));

const CLIPS = [
  { name: 'idle',   script: 'idle.mjs',   args: ['model.fbx'] },
  { name: 'walk',   script: 'walk.mjs',   args: ['model.fbx'] },
  { name: 'run',    script: 'run.mjs',    args: ['model.fbx'] },
  { name: 'jump',   script: 'jump.mjs',   args: ['model.fbx'] },
  { name: 'sit',    script: 'sit.mjs',    args: ['model.fbx'] },
  { name: 'stairs', script: 'stairs.mjs', args: ['model.fbx'] },
  { name: 'grab',   script: 'grab.mjs',   args: ['model.fbx'] },
  { name: 'swim',   script: 'swim.mjs',   args: ['model.fbx'] },
  { name: 'crawl',  script: 'crawl.mjs',  args: ['model.fbx'] },
  { name: 'climb',  script: 'climb.mjs',  args: ['model.fbx'] },
  { name: 'mocap',  script: 'mocap.mjs',  args: ['--demo'] },
];

const pad = (s, w) => String(s).padEnd(w);
const results = [];
let allPass = true;

console.log(`Verifikasi otomatis ${CLIPS.length} klip animasi (${fast ? 'mode --fast' : doRender ? 'regen + render' : 'regen penuh'})...\n`);

for (const item of CLIPS) {
  const t0 = Date.now();
  let runOk = true, errMsg = '';

  if (!fast) {
    const r = spawnSync(process.execPath, [join(scriptDir, item.script), ...item.args], { encoding: 'utf8' });
    if (r.status !== 0) {
      runOk = false;
      errMsg = (r.stderr || r.stdout || `exit ${r.status}`).trim().split('\n')[0];
    } else if (doRender) {
      const rr = spawnSync(process.execPath, [join(scriptDir, 'render.mjs'), `preview-${item.name}.png`], { encoding: 'utf8' });
      if (rr.status !== 0) { runOk = false; errMsg = 'render gagal'; }
    }
  }

  const clipPath = `clips/${item.name}.json`;
  const repPath = `report-${item.name}.json`;
  const prevPath = `preview-${item.name}.png`;

  let report = null, clip = null, loopOk = true, schemaOk = false;
  if (existsSync(repPath)) report = JSON.parse(readFileSync(repPath, 'utf8'));
  if (existsSync(clipPath)) {
    clip = JSON.parse(readFileSync(clipPath, 'utf8'));
    schemaOk = clip.rotationFormat === 'euler-deg-xyz' && Array.isArray(clip.tracks) && clip.tracks.length >= 19;
    if (clip.loop) {
      loopOk = clip.tracks.every(tr => tr.keys.length >= 2 && tr.keys[0].v.join() === tr.keys[tr.keys.length - 1].v.join());
    }
  }
  const hasPreview = existsSync(prevPath);
  const reportPass = !!report?.pass;
  const ok = runOk && reportPass && schemaOk && loopOk && hasPreview;
  if (!ok) allPass = false;

  const slip = report?.maxSlipCmPerFrame ?? report?.maxHandSlipCmPerFrame ?? report?.maxFootSlipCmPerFrame ?? '-';
  const ik = report?.maxIkMissCm ?? report?.maxArmIkMissCm ?? '-';
  const minY = report?.lowestMeshCm ?? report?.lowestFloorMeshCm ?? '-';
  const ms = ((Date.now() - t0) / 1000).toFixed(1) + 's';

  results.push({
    name: item.name,
    status: ok ? 'LULUS' : 'GAGAL',
    dur: clip ? `${clip.duration}s` : '-',
    tracks: clip ? clip.tracks.length : 0,
    slip, ik, minY,
    loop: clip?.loop ? (loopOk ? 'OK' : 'PUTUS') : 'non-loop',
    preview: hasPreview ? 'ada' : 'HILANG',
    time: ms,
    err: errMsg || (!reportPass ? 'report.pass=false' : !schemaOk ? 'schema' : !loopOk ? 'loop' : !hasPreview ? 'no-png' : ''),
  });
}

if (existsSync('frames.json')) unlinkSync('frames.json');

const header = `${pad('KLIP', 9)} ${pad('STATUS', 7)} ${pad('DUR', 6)} ${pad('TRACK', 6)} ${pad('SLIP', 7)} ${pad('IK', 6)} ${pad('MIN-Y', 7)} ${pad('LOOP', 9)} ${pad('PNG', 7)} ${pad('WAKTU', 6)} CATATAN`;
console.log(header);
console.log('-'.repeat(header.length + 10));
for (const r of results) {
  console.log(`${pad(r.name, 9)} ${pad(r.status, 7)} ${pad(r.dur, 6)} ${pad(r.tracks, 6)} ${pad(r.slip, 7)} ${pad(r.ik, 6)} ${pad(r.minY, 7)} ${pad(r.loop, 9)} ${pad(r.preview, 7)} ${pad(r.time, 6)} ${r.err}`);
}
const passed = results.filter(r => r.status === 'LULUS').length;
console.log(`\nRINGKASAN: ${passed}/${results.length} klip LULUS -> ${allPass ? 'SEMUA LULUS' : 'ADA YANG GAGAL'}`);
process.exit(allPass ? 0 : 1);
