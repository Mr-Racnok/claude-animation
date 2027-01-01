// Verifikator otomatis INDEPENDEN multi-model (FBX & GLB, unit cm maupun meter):
// - Menerima --model <path> --bone-map <path> --rig-limits <path> --out-dir <dir> (output terpisah per model!)
// - TIDAK percaya report.pass dari generator; menghitung sendiri tabrakan & jarak menempel (anti-melayang <= 0.5 cm) berbasis vertex ter-skinning via collision.mjs!
// - Menjalankan 5 TES NEGATIF wajib (box, mesh BVH, anti-tunneling, self-collision, tangan melayang 3 cm) -> verifier HARUS GAGAL pada semua tes negatif!
// Pakai:
//   node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs [--model pria-remaja.glb --bone-map bone-map-pria-remaja.json --rig-limits rig-limits-pria-remaja.json] [--fast] [--render] [--only=a,b]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadRig, parseCliArgs, V, deg, clamp } from './rig.mjs';
import { createSkinSampler, checkClipCollisions, applyClipPoseAtTime, MAX_GAP_CM } from './collision.mjs';
import { renderFramesData } from './render.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rawArgs = new Set(process.argv.slice(2));
const fast = rawArgs.has('--fast');
const doRender = rawArgs.has('--render');
const onlyArg = process.argv.find(a => a.startsWith('--only='));
const onlySet = onlyArg ? new Set(onlyArg.slice(7).split(',')) : null;
const scriptDir = dirname(fileURLToPath(import.meta.url));

const commonArgs = ['--model', cli.model, '--out-dir', cli.outDir, '--no-frames'];
if (cli.boneMap) commonArgs.push('--bone-map', cli.boneMap);
if (cli.rigLimits) commonArgs.push('--rig-limits', cli.rigLimits);

const CLIPS = [
  { name: 'idle',   script: 'idle.mjs',   args: [...commonArgs], views: ['front34', 'side'], layout: null },
  { name: 'walk',   script: 'walk.mjs',   args: [...commonArgs], views: ['side', 'front34'], layout: null },
  { name: 'run',    script: 'run.mjs',    args: [...commonArgs], views: ['side', 'front34'], layout: null },
  { name: 'jump',   script: 'jump.mjs',   args: [...commonArgs], views: ['side', 'front34'], layout: 'tall' },
  { name: 'sit',    script: 'sit.mjs',    args: [...commonArgs], views: ['side'],            layout: null },
  { name: 'stairs', script: 'stairs.mjs', args: [...commonArgs], views: ['side'],            layout: 'tall' },
  { name: 'grab',   script: 'grab.mjs',   args: [...commonArgs], views: ['side', 'front34'], layout: null },
  { name: 'swim',   script: 'swim.mjs',   args: [...commonArgs], views: ['side', 'swim34'],  layout: null },
  { name: 'crawl',  script: 'crawl.mjs',  args: [...commonArgs], views: ['side', 'low34'],   layout: 'low' },
  { name: 'climb',  script: 'climb.mjs',  args: [...commonArgs], views: ['side', 'back34'],  layout: 'tall' },
  { name: 'mocap',  script: 'mocap.mjs',  args: ['--demo', ...commonArgs], views: ['front34', 'side'], layout: null },
].filter(c => !onlySet || onlySet.has(c.name));

const pad = (s, w) => String(s).padEnd(w);
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const sampler = createSkinSampler(rig);

console.log(`=== MODEL: ${cli.model} (tinggi=${(rig.height * rig.unitToCm).toFixed(1)} cm, satuan=${rig.unitToCm > 10 ? 'meter' : 'cm'}, out=${cli.outDir}) ===`);
console.log(`Verifikasi independen ${CLIPS.length} klip (${fast ? '--fast' : 'regen penuh'} + cek tabrakan & anti-melayang <= ${MAX_GAP_CM}cm pada ${sampler.count} vertex ter-skinning)...\n`);

const results = [];
let allPass = true;

for (const item of CLIPS) {
  const t0 = Date.now();
  let runOk = true, errMsg = '';

  if (!fast) {
    const r = spawnSync(process.execPath, [join(scriptDir, item.script), ...item.args], { encoding: 'utf8' });
    if (r.status !== 0) {
      runOk = false;
      errMsg = (r.stderr || r.stdout || `exit ${r.status}`).trim().split('\n')[0];
    }
  }

  const clipPath = cli.clipPath(item.name);
  const prevPath = cli.previewPath(item.name);
  let clip = null, schemaOk = false, loopOk = true, colRes = null;

  if (existsSync(clipPath)) {
    clip = JSON.parse(readFileSync(clipPath, 'utf8'));
    schemaOk = clip.rotationFormat === 'euler-deg-xyz' &&
      Array.isArray(clip.tracks) && clip.tracks.length >= 19 &&
      Array.isArray(clip.colliders) && Array.isArray(clip.contacts);
    if (clip.loop) {
      loopOk = clip.tracks.every(tr => tr.keys.length >= 2 && tr.keys[0].v.join() === tr.keys[tr.keys.length - 1].v.join());
    }
    if (schemaOk) {
      colRes = checkClipCollisions(rig, clip, { sampler, substeps: 2, checkSelf: true });
    }
  }

  if (doRender && clip && colRes) {
    const shotCount = (item.name === 'sit' || item.name === 'stairs') ? 12 : 8;
    const shotTimes = [];
    for (let s = 0; s < shotCount; s++) {
      shotTimes.push(+(s * clip.duration / (clip.loop ? shotCount : shotCount - 1)).toFixed(2));
    }
    if (!colRes.pass && colRes.worstViolation) {
      const wt = +colRes.worstViolation.t.toFixed(2);
      const nearIdx = shotTimes.reduce((best, tv, idx) => Math.abs(tv - wt) < Math.abs(shotTimes[best] - wt) ? idx : best, 0);
      if (Math.abs(shotTimes[nearIdx] - wt) > 0.025) shotTimes[nearIdx] = wt;
    }
    const frames = [];
    for (const t of shotTimes) {
      applyClipPoseAtTime(rig, clip, t);
      const trisFlat = rig.meshFlat();
      const cz = item.name === 'stairs' && clip.props?.stairs
        ? (t < 2.8 ? rig.wp('hips').z : clip.props.stairs.z0 + 2.0 * clip.props.stairs.tread)
        : item.name === 'grab' ? 0.125 * rig.height
        : item.name === 'climb' ? 0.08 * rig.height
        : item.name === 'crawl' ? 0.055 * rig.height
        : rig.wp('hips').z;
      const vPts = [];
      for (const [tk, pts] of colRes.violationPointsByTime.entries()) {
        if (Math.abs(parseFloat(tk) - t) <= 0.025) vPts.push(...pts);
      }
      frames.push({ trisFlat, cz, t, label: '', violations: vPts.slice(0, 160) });
    }
    renderFramesData({
      height: rig.height,
      colliders: clip.colliders,
      waterY: clip.props?.water?.y ?? null,
      ladder: clip.props?.ladder || null,
      stairs: clip.props?.stairs || null,
      layout: item.layout,
      views: item.views,
      frames,
    }, prevPath);
  }

  const hasPreview = existsSync(prevPath);
  const colPass = !!colRes?.pass;
  const ok = runOk && schemaOk && loopOk && colPass && hasPreview;
  if (!ok) allPass = false;

  const wv = colRes?.worstViolation;
  const worstStr = wv ? `${wv.kind}: ${wv.part}->${wv.collider} (${wv.depthCm}cm @${wv.t}s)` : '-';

  results.push({
    name: item.name,
    status: ok ? 'LULUS' : 'GAGAL',
    decl: colRes ? colRes.maxDeclaredPenCm : '-',
    undecl: colRes ? colRes.maxUndeclaredPenCm : '-',
    self: colRes ? colRes.maxSelfPenCm : '-',
    gap: colRes ? colRes.maxFloatingGapCm : '-',
    tun: colRes ? colRes.tunnelCount : '-',
    loop: clip?.loop ? (loopOk ? 'OK' : 'PUTUS') : 'non-loop',
    time: ((Date.now() - t0) / 1000).toFixed(1) + 's',
    note: errMsg || (!schemaOk ? 'schema/colliders hilang' : !loopOk ? 'loop putus' : !hasPreview ? 'png hilang' : worstStr),
    issues: colRes?.issues || [],
    perContact: colRes?.perContact || [],
    selfDetail: colRes?.selfCollision || null,
  });
}

if (existsSync(cli.framesPath())) unlinkSync(cli.framesPath());

const header = `${pad('KLIP', 8)} ${pad('STATUS', 7)} ${pad('DECL', 6)} ${pad('UNDECL', 7)} ${pad('SELF', 6)} ${pad('GAP', 7)} ${pad('TUN', 4)} ${pad('LOOP', 9)} ${pad('WAKTU', 6)} PELANGGARAN TERBURUK`;
console.log(header);
console.log('-'.repeat(header.length + 28));
for (const r of results) {
  console.log(`${pad(r.name, 8)} ${pad(r.status, 7)} ${pad(r.decl, 6)} ${pad(r.undecl, 7)} ${pad(r.self, 6)} ${pad(r.gap, 7)} ${pad(r.tun, 4)} ${pad(r.loop, 9)} ${pad(r.time, 6)} ${r.note}`);
}

const failing = results.filter(r => r.issues.length > 0);
if (failing.length > 0) {
  console.log('\n=== RINCIAN PELANGGARAN PER KLIP ===');
  for (const r of failing) {
    console.log(`[${r.name}] maxGap=${r.gap}cm self=(L:${r.selfDetail?.leftArmTorsoCm}cm R:${r.selfDetail?.rightArmTorsoCm}cm legs:${r.selfDetail?.legLegCm}cm)`);
    for (const iss of r.issues.slice(0, 10)) {
      console.log(`  - ${iss.kind.padEnd(20)} ${iss.part} -> ${iss.collider} : ${iss.maxDepthCm} cm @${iss.t}s (${iss.count} hits)`);
    }
    if (r.issues.length > 10) console.log(`  ... (+${r.issues.length - 10} pelanggaran lainnya)`);
  }
}

// ---------- TES NEGATIF WAJIB (dihitung dinamis dari ukuran & posisi tulang rig aktual!) ----------
console.log('\n=== TES NEGATIF (HARUS GAGAL oleh detektor) ===');
let negAllCaught = true;
const idleClipPath = cli.clipPath('idle');
const runClipPath = cli.clipPath('run');
const cm = rig.cm;
rig.reset();
const chestPt = rig.wp('spine2').clone();

if (existsSync(idleClipPath)) {
  const baseIdle = JSON.parse(readFileSync(idleClipPath, 'utf8'));
  const shortIdle = {
    ...baseIdle,
    duration: 0.2,
    tracks: baseIdle.tracks.map(tr => ({ ...tr, keys: tr.keys.slice(0, 7) })),
  };

  // Negatif 1: Box menembus dada
  const negBoxClip = { ...shortIdle, colliders: [...shortIdle.colliders, { id: 'neg_box', type: 'box', center: [chestPt.x, chestPt.y, chestPt.z], size: [22 * cm, 22 * cm, 22 * cm] }] };
  const nb = checkClipCollisions(rig, negBoxClip, { sampler, substeps: 1, checkSelf: false });
  const nbOk = !nb.pass && nb.maxUndeclaredPenCm > 2;
  console.log(`NEG-1 BOX-DI-DADA      : detektor=${nb.pass ? 'LULUS (SALAH!)' : 'GAGAL (BENAR)'} depth=${nb.maxUndeclaredPenCm}cm`);
  if (!nbOk) negAllCaught = false;

  // Negatif 2: Arbitrary Mesh (three-mesh-bvh) menembus dada
  const bvhBox = new THREE.BoxGeometry(20 * cm, 20 * cm, 20 * cm);
  const bp = bvhBox.attributes.position, bPos = [];
  for (let i = 0; i < bp.count; i++) bPos.push(bp.getX(i), bp.getY(i), bp.getZ(i));
  const negMeshClip = {
    ...shortIdle,
    colliders: [...shortIdle.colliders, { id: 'neg_bvh_mesh', type: 'mesh', positions: bPos, indices: Array.from(bvhBox.index.array), center: [chestPt.x, chestPt.y, chestPt.z] }],
  };
  const nm = checkClipCollisions(rig, negMeshClip, { sampler, substeps: 1, checkSelf: false });
  const nmOk = !nm.pass && nm.maxUndeclaredPenCm > 2;
  console.log(`NEG-2 MESH-BVH-DI-DADA : detektor=${nm.pass ? 'LULUS (SALAH!)' : 'GAGAL (BENAR)'} depth=${nm.maxUndeclaredPenCm}cm`);
  if (!nmOk) negAllCaught = false;
  bvhBox.dispose();

  // Negatif 3: Benda tipis di lintasan ayun kaki lari (uji anti-tunneling!)
  if (existsSync(runClipPath)) {
    const runClip = JSON.parse(readFileSync(runClipPath, 'utf8'));
    const fastRun = {
      ...runClip,
      tracks: runClip.tracks.map(tr => ({ ...tr, keys: tr.keys.filter((_, i) => i % 2 === 0).slice(0, 8) })),
      colliders: [...runClip.colliders, { id: 'neg_thin_bar', type: 'cylinder', center: [0, rig.m.ankleY + 0.25 * rig.legLen, rig.m.hipZ], radius: 1.5 * cm, height: 80 * cm, axis: 'x' }],
    };
    const nt = checkClipCollisions(rig, fastRun, { sampler, substeps: 2, checkSelf: false });
    const ntOk = !nt.pass;
    console.log(`NEG-3 TUNNEL-PALANG    : detektor=${nt.pass ? 'LULUS (SALAH!)' : 'GAGAL (BENAR)'} undecl=${nt.maxUndeclaredPenCm}cm tunnel=${nt.tunnelCount}`);
    if (!ntOk) negAllCaught = false;
  } else {
    console.log('NEG-3 TUNNEL-PALANG    : dilewati (clips/run.json belum ada)');
    negAllCaught = false;
  }

  // Negatif 4: Self-collision — lengan kanan sengaja diarahkan menembus dada lewat setArmDirs!
  rig.reset();
  rig.setArmDirs('right', V(0.25, -0.75, 0.6), V(0.88, 0.28, -0.38));
  const negEUA = new THREE.Euler().setFromQuaternion(rig.rest.rightUpperArm.q.clone().invert().multiply(rig.B.rightUpperArm.quaternion), 'XYZ');
  const negEFA = new THREE.Euler().setFromQuaternion(rig.rest.rightLowerArm.q.clone().invert().multiply(rig.B.rightLowerArm.quaternion), 'XYZ');
  const negRUA = [negEUA.x, negEUA.y, negEUA.z].map(a => +deg(a).toFixed(3));
  const negRFA = [negEFA.x, negEFA.y, negEFA.z].map(a => +deg(a).toFixed(3));
  const negSelfClip = {
    ...shortIdle,
    tracks: shortIdle.tracks.map(tr => {
      if (tr.bone === rig.B.rightUpperArm.name) return { ...tr, keys: tr.keys.map(k => ({ t: k.t, v: negRUA })) };
      if (tr.bone === rig.B.rightLowerArm.name) return { ...tr, keys: tr.keys.map(k => ({ t: k.t, v: negRFA })) };
      return tr;
    }),
  };
  const ns = checkClipCollisions(rig, negSelfClip, { sampler, substeps: 1, checkSelf: true });
  const nsOk = !ns.pass && ns.maxSelfPenCm > 2.0;
  console.log(`NEG-4 SELF-LENGAN-DADA : detektor=${ns.pass ? 'LULUS (SALAH!)' : 'GAGAL (BENAR)'} self=${ns.maxSelfPenCm}cm`);
  if (!nsOk) negAllCaught = false;

  // Negatif 5: Cek melayang — tangan kanan menempel persis di benda (0 cm) lalu digeser 3 cm menjauh -> HARUS GAGAL!
  function solveRightArmAt(wristTarget, handWorldQ) {
    const sh = rig.wp('rightUpperArm');
    const rUA = sh.distanceTo(rig.wp('rightLowerArm'));
    const rFA = rig.wp('rightLowerArm').distanceTo(rig.wp('rightHand'));
    const diff = wristTarget.clone().sub(sh);
    const len = clamp(diff.length(), Math.abs(rUA - rFA) + 2 * cm, (rUA + rFA) * 0.994);
    const dir = diff.clone().normalize();
    const poleDir = V(-0.65, -0.60, -0.45).normalize();
    const ang = Math.acos(clamp((rUA ** 2 + len ** 2 - rFA ** 2) / (2 * rUA * len), -1, 1));
    const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();
    const elbow = sh.clone().addScaledVector(dir, rUA * Math.cos(ang)).addScaledVector(pole, rUA * Math.sin(ang));
    rig.aim('rightUpperArm', 'rightLowerArm', elbow.clone().sub(sh));
    rig.aim('rightLowerArm', 'rightHand', wristTarget.clone().sub(rig.wp('rightLowerArm')));
    rig.setWorld('rightHand', handWorldQ);
    rig.obj.updateMatrixWorld(true);
  }
  const eulerDeg = k => {
    const e = new THREE.Euler().setFromQuaternion(rig.rest[k].q.clone().invert().multiply(rig.B[k].quaternion), 'XYZ');
    return [e.x, e.y, e.z].map(a => +deg(a).toFixed(3));
  };
  const staticIdle = {
    ...shortIdle,
    tracks: shortIdle.tracks.map(tr => ({ ...tr, keys: tr.keys.map(k => ({ t: k.t, v: tr.keys[0].v })) })),
  };

  // Pose baseline: tangan kanan menyentuh persis permukaan silinder (0.00 cm)
  applyClipPoseAtTime(rig, staticIdle, 0);
  rig.setArmDirs('right', V(-0.22, -0.78, 0.58), V(-0.10, -0.15, 0.98), 0);
  const baseHandWQ = rig.wq('rightHand').clone();
  const baseWristW = rig.wp('rightHand').clone();
  const baseArmRots = {
    [rig.B.rightUpperArm.name]: eulerDeg('rightUpperArm'),
    [rig.B.rightLowerArm.name]: eulerDeg('rightLowerArm'),
    [rig.B.rightHand.name]: eulerDeg('rightHand'),
  };
  const handBuf = sampler.sampleWorldPositions();
  let hx = 0, hy = 0, hz = -1e9;
  for (const vi of sampler.partVertIndices.rightHand || []) {
    const vz = handBuf[vi * 3 + 2];
    if (vz > hz) { hx = handBuf[vi * 3]; hy = handBuf[vi * 3 + 1]; hz = vz; }
  }
  const objR = 3.2 * cm, objH = 18 * cm;
  const handPropCol = { id: 'neg_hand_obj', type: 'cylinder', center: [hx, hy, hz + objR], radius: objR, height: objH, axis: 'y' };
  const makeHandClip = armRots => ({
    ...staticIdle,
    colliders: [...staticIdle.colliders, handPropCol],
    contacts: [...staticIdle.contacts, { part: 'rightHand', collider: 'neg_hand_obj', t0: 0, t1: staticIdle.duration }],
    tracks: staticIdle.tracks.map(tr => armRots[tr.bone] ? { ...tr, keys: tr.keys.map(k => ({ t: k.t, v: armRots[tr.bone] })) } : tr),
  });
  const baseHandRes = checkClipCollisions(rig, makeHandClip(baseArmRots), { sampler, substeps: 1, checkSelf: false });
  const baseObjGap = baseHandRes.perContact.find(c => c.collider === 'neg_hand_obj')?.maxGapCm ?? 999;

  // Geser tangan kanan 3.0 cm menjauh (-Z) dari benda -> WAJIB GAGAL (FLOATING_CONTACT ~3.0 cm)!
  applyClipPoseAtTime(rig, staticIdle, 0);
  solveRightArmAt(baseWristW.clone().add(V(0, 0, -3.0 * cm)), baseHandWQ);
  const shiftedArmRots = {
    [rig.B.rightUpperArm.name]: eulerDeg('rightUpperArm'),
    [rig.B.rightLowerArm.name]: eulerDeg('rightLowerArm'),
    [rig.B.rightHand.name]: eulerDeg('rightHand'),
  };
  const nf = checkClipCollisions(rig, makeHandClip(shiftedArmRots), { sampler, substeps: 1, checkSelf: false });
  const shiftedObjGap = nf.perContact.find(c => c.collider === 'neg_hand_obj')?.maxGapCm ?? 0;
  const nfOk = baseHandRes.pass && baseObjGap <= 0.1 && !nf.pass && shiftedObjGap >= 2.8 && nf.issues.some(i => i.kind === 'FLOATING_CONTACT');
  console.log(`NEG-5 TANGAN-GESER-3CM : tempel=${baseObjGap}cm(${baseHandRes.pass ? 'LULUS' : 'GAGAL'}) -> geser3cm: detektor=${nf.pass ? 'LULUS (SALAH!)' : 'GAGAL (BENAR)'} gap=${shiftedObjGap}cm`);
  if (!nfOk) negAllCaught = false;
} else {
  console.log('Tes negatif tidak bisa dijalankan (idle clip belum ada).');
  negAllCaught = false;
}

const passed = results.filter(r => r.status === 'LULUS').length;
console.log(`\nRINGKASAN [${cli.modelStem}]: ${passed}/${results.length} LULUS | TES NEGATIF: ${negAllCaught ? '5/5 TERTANGKAP' : 'ADA YANG LOLOS!'}`);
process.exit(allPass && negAllCaught ? 0 : 1);
