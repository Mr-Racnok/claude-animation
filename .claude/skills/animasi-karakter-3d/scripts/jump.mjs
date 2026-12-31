// Loncat di tempat (jump in place) looping:
// - Antisipasi 0.35 dtk (lutut menekuk ~90°, badan condong depan, lengan ayun jauh ke belakang, kaki terkunci di lantai)
// - Tolakan eksplosif (triple extension pinggul-lutut-pergelangan kaki bertumpu di sendi bola kaki MTP tanpa slip, lengan mengayun tinggi ke atas)
// - Fase udara balistik dengan hang time ~0.16 dtk di puncak (+40 cm di atas lantai, knee tuck atletis)
// - Pendaratan lembut ujung/bola kaki duluan + pemulihan mendarat 0.30 dtk (lutut ~62° meredam hentakan) -> kembali berdiri mulus
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/jump.mjs [model.fbx]
// Output: clips/jump.json, report-jump.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandBlend, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

// ---------- parameter waktu & tinggi lompatan (patokan SKILL.md §10) ----------
const FPS = 60;
const N = 96;               // 96 frame @ 60 fps = 1.60 dtk/siklus
const T = N / FPS;          // 1.60 dtk
const T_CROUCH_START = 0.14;
const T_CROUCH_LOW = 0.49;  // antisipasi = 0.35 dtk (target 0.3 - 0.4 dtk)
const T_TAKEOFF = 0.65;     // tolakan eksplosif = 0.16 dtk
const T_LAND = 1.07;        // durasi di udara = 0.42 dtk (hang time puncak ~0.16 dtk)
const T_RECOVER_LOW = 1.24; // penyerapan mendarat = 0.17 dtk
const T_RECOVER_END = 1.46; // pemulihan berdiri selesai (total landing recovery ~0.32 dtk)

const FOOT_X = 11.2 * k;    // lebar kuda-kuda nyaman & atletis
const ankleY = rest.leftFoot.wp.y;
const toeJointY = rest.leftToes.wp.y; // ~0.75 cm, tinggi pusat sendi pangkal jari (MTP)
const BALL = { y: toeJointY - ankleY, z: rest.leftToes.wp.z - rest.leftFoot.wp.z };
const hipZRest = rest.hips.wp.z;
const hipYStand = rest.hips.wp.y - 0.3 * k; // berdiri tegak alami dengan lutut sangat lembut (~10°-12°)
const JUMP_H = 39 * k;      // tinggi lompatan CoM di puncak (cm)

// Posisi pergelangan kaki saat telapak berguling pada sendi bola kaki (MTP) — titik tumpu 100% diam!
function rollBall(pitchDeg) { // pitch negatif = tumit terangkat bertumpu pada bola kaki
  const a = rad(pitchDeg), y = -BALL.y, z = -BALL.z;
  return {
    z: hipZRest + BALL.z + z * Math.cos(a) - y * Math.sin(a),
    y: ankleY + BALL.y + y * Math.cos(a) + z * Math.sin(a),
    pitch: pitchDeg,
  };
}

// Interpolasi mulus antar segmen waktu
function evalCurve(t, pts) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
    if (t <= t1) return lerp(v0, v1, smooth((t - t0) / (t1 - t0)));
  }
  return pts[pts.length - 1][1];
}

// Kurva tinggi & posisi pinggul (menggabungkan antisipasi dalam, busur parabola dengan hang time, dan redaman mendarat)
function hipTargetAt(t) {
  let dy = 0, dz = 0;
  if (t < T_TAKEOFF) {
    dy = evalCurve(t, [
      [0.00, 0],
      [T_CROUCH_START, 0],
      [T_CROUCH_LOW, -26.5 * k],   // jongkok antisipasi (lutut ~90°)
      [T_TAKEOFF, 5.5 * k],        // ekstensi penuh saat lepas landas bertumpu ujung kaki
    ]);
    dz = evalCurve(t, [
      [0.00, 0],
      [T_CROUCH_START, 0],
      [T_CROUCH_LOW, -7.5 * k],    // pinggul sedikit mundur mengimbangi badan condong depan
      [T_TAKEOFF, 0.5 * k],
    ]);
  } else if (t <= T_LAND) {
    // Busur balistik dengan sedikit aksen hang time di puncak (u ∈ [0, 1])
    const u = (t - T_TAKEOFF) / (T_LAND - T_TAKEOFF);
    const parab = 4 * u * (1 - u);
    const hangArc = 0.78 * parab + 0.22 * Math.sin(Math.PI * u) ** 0.75; // menahan sedikit lebih lama di puncak
    const baseY = lerp(5.5 * k, 2.0 * k, u);
    dy = baseY + JUMP_H * hangArc;
    dz = lerp(0.5 * k, -1.5 * k, u) - 2.0 * k * parab;
  } else {
    dy = evalCurve(t, [
      [T_LAND, 2.0 * k],
      [T_RECOVER_LOW, -13.5 * k],  // lutut ~62° meredam energi pendaratan (patokan SKILL.md ~60°)
      [T_RECOVER_END, 0.5 * k],    // sedikit overshoot elastis saat tegak
      [T, 0],
    ]);
    dz = evalCurve(t, [
      [T_LAND, -1.5 * k],
      [T_RECOVER_LOW, -5.0 * k],
      [T_RECOVER_END, 0],
      [T, 0],
    ]);
  }
  return { y: hipYStand + dy, z: hipZRest + dz };
}

// Target kaki per waktu: terkunci di lantai saat menapak, terangkat & menekuk atletis saat di udara
function footAt(t) {
  if (t < T_TAKEOFF) {
    // Datar sempurna selama berdiri & antisipasi, lalu tumit terangkat mendorong dari bola kaki di 0.57..0.65 dtk
    const pushU = clamp((t - 0.56) / (T_TAKEOFF - 0.56), 0, 1);
    const pitch = -40 * smooth(pushU);
    return { ...rollBall(pitch), grounded: true, onBall: pushU > 0.02 };
  }
  if (t <= T_LAND) {
    const u = (t - T_TAKEOFF) / (T_LAND - T_TAKEOFF);
    const r0 = rollBall(-40), r1 = rollBall(-24);
    const parab = 4 * u * (1 - u);
    const hangArc = 0.78 * parab + 0.22 * Math.sin(Math.PI * u) ** 0.75;
    // Tambahan knee tuck atletis di sekitar puncak (kaki terlipat halus ~12 cm lebih tinggi dari busur pinggul)
    const tuck = Math.sin(Math.PI * clamp((u - 0.08) / 0.80, 0, 1)) ** 1.6;
    const y = lerp(r0.y, r1.y, u) + (JUMP_H + 11 * k) * hangArc + 5 * k * tuck;
    const z = lerp(r0.z, r1.z, u) - 8 * k * tuck; // betis sedikit tertarik ke belakang saat tuck
    // Ujung kaki meruncing ke bawah (-46°) saat naik & puncak, lalu siap mendarat (-24°) di akhir
    const pitch = evalCurve(u, [[0, -40], [0.25, -48], [0.65, -36], [1, -24]]);
    return { y, z, pitch, grounded: false, onBall: false };
  }
  // Pendaratan lembut: bola kaki menyentuh dulu (-24°), lalu tumit turun rata (0°) dalam 0.08 dtk tanpa meluncur!
  const landU = clamp((t - T_LAND) / 0.08, 0, 1);
  const pitch = -24 * (1 - smooth(landU));
  return { ...rollBall(pitch), grounded: true, onBall: landU < 0.98 };
}

// Orientasi lengan berbasis basis ortonormal + wrist follow-through + 30 tulang jari dinamis
function setArm(side, sx, swingDeg, elbowDeg, outDeg, wristFlex, wristRad, handA, handB, handAlpha) {
  const sw = rad(swingDeg), el = rad(elbowDeg), out = rad(outDeg);
  const uDir = V(sx * Math.sin(out), -Math.cos(sw), Math.sin(sw)).normalize();
  const fDir = V(sx * Math.sin(out) * 0.55, -Math.cos(sw + el), Math.sin(sw + el)).normalize();
  setArmDirs(side, uDir, fDir, 0);
  bendWrist(side, wristFlex, wristRad, 0);
  setHandBlend(side, handA, handB, handAlpha);
}

function setUpper(t, hipY, hipZ) {
  reset();
  const hipWorld = V(rest.hips.wp.x, hipY, hipZ);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Condong badan: condong depan saat antisipasi (+28°), tegak/sedikit busung saat tolakan (-4°), condong depan saat mendarat (+19°)
  const lean = evalCurve(t, [
    [0.00, 1],
    [T_CROUCH_START, 1],
    [T_CROUCH_LOW, 28],
    [T_TAKEOFF, -4],
    [0.86, 5],
    [T_LAND, 8],
    [T_RECOVER_LOW, 19],
    [T_RECOVER_END, 1],
    [T, 1],
  ]);
  turn('hips', X, lean * 0.25);
  turn('spine', X, lean * 0.30);
  turn('spine1', X, lean * 0.25);
  turn('spine2', X, lean * 0.20);
  // Kepala selalu menjaga pandangan ke depan (sedikit mendongak saat puncak lompatan)
  const headPitch = -lean * 0.82 - evalCurve(t, [[0.55, 0], [0.78, 6], [1.05, 0], [T, 0]]);
  turn('neck', X, headPitch * 0.45);
  turn('head', X, headPitch * 0.55);

  // Ayunan lengan ekspresif: ayun jauh ke belakang saat antisipasi -> melecut tinggi ke atas kepala saat lompat -> seimbang saat mendarat
  const armSwing = evalCurve(t, [
    [0.00, 2],
    [T_CROUCH_START, 2],
    [T_CROUCH_LOW, -54],     // wind-up ke belakang
    [T_TAKEOFF, 118],        // lecutan eksplosif ke atas depan
    [0.79, 134],             // puncak jangkauan lengan di udara
    [0.95, 72],              // turun halus menjaga keseimbangan
    [T_LAND, 24],
    [T_RECOVER_LOW, -24],    // counterbalance ke belakang saat meredam mendarat
    [T_RECOVER_END, 4],
    [T, 2],
  ]);
  const elbowFlex = evalCurve(t, [
    [0.00, 14],
    [T_CROUCH_START, 14],
    [T_CROUCH_LOW, 24],
    [0.57, 68],              // siku menekuk dinamis saat lengan melewati rusuk menuju atas
    [T_TAKEOFF, 34],
    [0.86, 48],
    [T_LAND, 32],
    [T_RECOVER_LOW, 44],
    [T_RECOVER_END, 16],
    [T, 14],
  ]);
  const armOut = evalCurve(t, [
    [0.00, 9],
    [T_CROUCH_LOW, 14],
    [T_TAKEOFF, 16],
    [0.86, 20],
    [T_RECOVER_LOW, 16],
    [T, 9],
  ]);

  // Gerak clavicle bahu: tertarik ke belakang saat ancang-ancang, lalu terangkat penuh (+16°) saat lengan melecut ke atas!
  const clavElev = evalCurve(t, [
    [0.00, -1],
    [T_CROUCH_START, -1],
    [T_CROUCH_LOW, -3],
    [T_TAKEOFF, 14],
    [0.80, 16],
    [0.98, 5],
    [T_LAND, 1],
    [T_RECOVER_LOW, -2],
    [T, -1],
  ]);
  const clavProtract = evalCurve(t, [
    [0.00, 0],
    [T_CROUCH_LOW, -8],
    [T_TAKEOFF, 7],
    [0.85, 5],
    [T_RECOVER_LOW, -5],
    [T, 0],
  ]);
  setClavicle('left', clavElev, clavProtract);
  setClavicle('right', clavElev, clavProtract);

  // Pergelangan tangan follow-through tertinggal ~0.08 dtk dari lecutan lengan
  const wristFlex = evalCurve(t, [
    [0.00, 4],
    [T_CROUCH_LOW, -10],
    [0.58, -18],    // tertinggal ke belakang saat lengan mulai melesat naik
    [0.74, 14],     // snap lembut mengikuti puncak ayunan atas
    [0.96, 12],
    [T_LAND, -8],
    [T_RECOVER_LOW, 14],
    [T_RECOVER_END, 5],
    [T, 4],
  ]);
  const wristRad = evalCurve(t, [
    [0.00, -6],
    [T_CROUCH_LOW, -10],
    [T_TAKEOFF, 6],
    [0.85, 4],
    [T_RECOVER_LOW, -8],
    [T, -6],
  ]);

  // Pose jari dinamis: relaxed (berdiri) -> softFist (ancang-ancang) -> openReach (melompat di udara) -> relaxed (mendarat)
  let handA = 'relaxed', handB = 'relaxed', handAlpha = 0;
  if (t < T_CROUCH_LOW) {
    handA = 'relaxed'; handB = 'softFist';
    handAlpha = 0.78 * smooth((t - T_CROUCH_START) / (T_CROUCH_LOW - T_CROUCH_START));
  } else if (t < 0.72) {
    handA = 'softFist'; handB = 'openReach';
    handAlpha = smooth((t - T_CROUCH_LOW) / (0.72 - T_CROUCH_LOW));
  } else if (t < 1.04) {
    handA = 'openReach'; handB = 'relaxed';
    handAlpha = smooth((t - 0.86) / (1.04 - 0.86));
  } else {
    handA = 'relaxed'; handB = 'relaxed'; handAlpha = 0;
  }

  setArm('left', 1, armSwing, elbowFlex, armOut, wristFlex, wristRad, handA, handB, handAlpha);
  setArm('right', -1, armSwing, elbowFlex, armOut, wristFlex, wristRad, handA, handB, handAlpha);
  rig.obj.updateMatrixWorld(true);
}

// ---------- praproses tinggi pinggul: pastikan IK selalu 100% terjangkau di seluruh fase menapak ----------
const hipTrack = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const ht = hipTargetAt(t), f = footAt(t);
  let y = ht.y;
  if (f.grounded) {
    setUpper(t, y, ht.z);
    for (const [side, sx] of [['left', 1], ['right', -1]]) {
      const h = wp(side + 'UpperLeg');
      const ft = V(sx * FOOT_X, f.y, f.z);
      const maxR = (rig.L1 + rig.L2) * 0.994;
      const flat = Math.hypot(ft.x - h.x, ft.z - h.z);
      const room = Math.sqrt(Math.max(maxR * maxR - flat * flat, 0));
      y = Math.min(y, y - (h.y - ft.y - room));
    }
  }
  hipTrack.push({ y, z: ht.z });
}

// ---------- rekam klip + verifikasi checklist SKILL.md ----------
const rec = recorder(rig, FPS);
let maxIkMiss = 0, maxSlip = 0, minMeshY = 1e9, maxAirMinMeshY = 0;
let standKnee = 0, crouchMaxKnee = 0, landMaxKnee = 0, hangFrames = 0;
const prevContact = { left: null, right: null };
const frames = [];
// 8 momen kunci lompatan yang paling informatif
const shotTimes = [0.00, 0.48, 0.64, 0.76, 0.86, 1.04, 1.23, 1.46];
const shotLabels = ['STAND', 'CROUCH', 'TAKEOFF', 'ASCENT', 'APEX-HANG', 'PRE-LAND', 'LAND-REC', 'UPRIGHT'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const ht = hipTrack[i], f = footAt(t);
  setUpper(t, ht.y, ht.z);

  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const targetAnkle = V(sx * FOOT_X, f.y, f.z);
    const miss = leg(side, targetAnkle, Z);
    maxIkMiss = Math.max(maxIkMiss, miss);

    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -f.pitch).multiply(rest[F].wq));
    if (f.pitch < 0) {
      // Transisi halus jari kaki saat lepas landas & sebelum mendarat agar tidak pernah menembus lantai
      let w = 0;
      if (f.grounded) w = 1;
      else if (t - T_TAKEOFF < 0.08) w = 1 - smooth((t - T_TAKEOFF) / 0.08);
      else if (T_LAND - t < 0.07) w = 1 - smooth((T_LAND - t) / 0.07);
      if (w > 0) {
        rig.obj.updateMatrixWorld(true);
        setWorld(toe, wq(toe).slerp(rest[toe].wq, w));
      }
    }
    rig.obj.updateMatrixWorld(true);

    const knAngle = deg(wp(side + 'LowerLeg').sub(wp(side + 'UpperLeg')).angleTo(wp(F).sub(wp(side + 'LowerLeg'))));
    if (i === 0 && side === 'left') standKnee = knAngle;
    if (t >= 0.35 && t <= 0.55) crouchMaxKnee = Math.max(crouchMaxKnee, knAngle);
    if (t >= T_LAND && t <= 1.35) landMaxKnee = Math.max(landMaxKnee, knAngle);

    // Cek slip titik tumpu bola kaki saat menapak
    if (f.grounded) {
      const localBall = V(0, BALL.y, BALL.z).applyQuaternion(rest[F].wq.clone().invert());
      const c = B[F].localToWorld(localBall.divide(B[F].getWorldScale(V())));
      if (prevContact[side]) maxSlip = Math.max(maxSlip, c.distanceTo(prevContact[side]));
      prevContact[side] = c;
    } else {
      prevContact[side] = null;
    }
  }

  rec.push(i);

  // Hitung tinggi mesh terendah (tiap 2 frame + semua shot + fase puncak udara)
  const isShot = shotIndices.includes(i);
  if (i % 2 === 0 || isShot || (!f.grounded && i < N)) {
    const m = rig.mesh();
    let fMinY = 1e9;
    for (const tri of m) for (const pt of tri) fMinY = Math.min(fMinY, pt[1]);
    minMeshY = Math.min(minMeshY, fMinY);
    if (!f.grounded) {
      maxAirMinMeshY = Math.max(maxAirMinMeshY, fMinY);
      if (fMinY >= 36 * k) hangFrames++; // berada di dekat puncak (hang zone)
    }
    if (isShot) {
      const idx = shotIndices.indexOf(i);
      frames.push({ tris: m, cz: hipZRest, t: +t.toFixed(2), label: shotLabels[idx], minY: +fMinY.toFixed(1) });
    }
  }
}

rec.save('clips/jump.json', {
  name: 'jump',
  duration: +T.toFixed(4),
  loop: true,
  params: {
    speedCmPerS: 0,
    jumpHeightCm: +JUMP_H.toFixed(1),
    anticipationS: +(T_CROUCH_LOW - T_CROUCH_START).toFixed(2),
    flightDurationS: +(T_LAND - T_TAKEOFF).toFixed(2),
    landingRecoveryS: +(T_RECOVER_END - T_LAND).toFixed(2),
  },
});

const saved = JSON.parse(readFileSync('clips/jump.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());

const report = {
  durationS: +T.toFixed(2),
  anticipationS: +(T_CROUCH_LOW - T_CROUCH_START).toFixed(2),
  flightDurationS: +(T_LAND - T_TAKEOFF).toFixed(2),
  apexHangTimeS: +(hangFrames / FPS).toFixed(2),
  peakAirClearanceCm: +maxAirMinMeshY.toFixed(1),
  standingKneeDeg: Math.round(standKnee),
  crouchMaxKneeDeg: Math.round(crouchMaxKnee),
  landingMaxKneeDeg: Math.round(landMaxKnee),
  maxSlipCmPerFrame: +maxSlip.toFixed(3),
  maxIkMissCm: +maxIkMiss.toFixed(2),
  lowestMeshCm: +minMeshY.toFixed(2),
  loopClosed,
};
report.pass =
  report.maxSlipCmPerFrame < 1 &&
  report.maxIkMissCm < 1 &&
  report.lowestMeshCm > -0.5 &&
  report.standingKneeDeg < 25 &&
  report.crouchMaxKneeDeg >= 78 &&
  report.crouchMaxKneeDeg <= 105 &&
  report.landingMaxKneeDeg >= 50 &&
  report.peakAirClearanceCm >= 35 &&
  report.loopClosed;

writeFileSync('report-jump.json', JSON.stringify(report, null, 2));
console.log(report);
console.log('minY tiap shot (cm):', frames.map(f => `${f.label}:${f.minY}`).join(' | '));
writeFileSync('frames.json', JSON.stringify({ bench: null, layout: 'tall', views: ['side', 'front34'], frames }));
