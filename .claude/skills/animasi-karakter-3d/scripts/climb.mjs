// Memanjat tangga vertikal (vertical ladder climbing) looping:
// - Pola diagonal kontralateral alami: tangan kiri + kaki kanan naik bersamaan (tangan mendahului kaki 5% siklus)
// - Kedua telapak tangan (overhand grip) dan bola kaki terkunci tepat pada anak tangga yang bergerak turun (-SPEED_Y) -> 0 slip!
// - Jarak tangga & lutut sedikit terbuka (frog turnout) agar lutut tidak menembus anak tangga
// - Weight shift lateral, counter-twist bahu vs pinggul, dan kepala menengadah melihat anak tangga di atas
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/climb.mjs [model.fbx]
// Output: clips/climb.json, report-climb.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, bendWrist, setHandBlend, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// ---------- parameter tangga & siklus memanjat ----------
const FPS = 60;
const N = 84;                    // 84 frame @ 60 fps = 1.40 dtk untuk memanjat 2 anak tangga
const T = N / FPS;               // 1.40 dtk
const RUNG = 32 * k;             // jarak antar anak tangga (32 cm standar ergonomis)
const SPEED_Y = (2 * RUNG) / T;  // ~45.7 cm/dtk (~0.46 m/s naik stabil)
const STANCE = 0.64;             // 64% menempel di anak tangga -> selalu 2-3 tumpuan aktif (stabil 3-point contact)

const WALL_Z = 38 * k;           // jarak bidang anak tangga di depan pinggul (bebas benturan lutut & jangkauan lengan ideal)
const LADDER_HALF_W = 24 * k;    // setengah lebar tangga (total lebar 48 cm)
const Y0 = 26 * k;               // ketinggian referensi anak tangga pada p=0 (26, 58, 90, 122, 154, 186 cm)

const HAND_X = 16.5 * k;         // lebar genggaman tangan kiri/kanan mantap di dalam tiang tangga
const FOOT_X = 11.5 * k;         // lebar pijakan kaki kiri/kanan mantap di anak tangga
const HIP_Y_BASE = 104 * k;      // postur tegak atletis (dorongan kaki bawah lurus ~20°, jangkauan tangan atas penuh)

// Fase kontralateral: tangan kiri + kaki kanan bersama (tangan mendahului kaki 5% siklus)
const LIMB_OFF = { leftHand: 0.00, rightFoot: 0.95, rightHand: 0.50, leftFoot: 0.45 };

// Ketinggian pendaratan tepat di atas anak tangga fisik:
// Pada p=0.00 (leftHand) dan p=0.50 (rightHand): anak tangga berada di Y0 + m * RUNG -> m=5 => 176 cm
const HAND_TOP_Y = Y0 + 5 * RUNG;
// Pada p=0.05 (rightFoot) dan p=0.55 (leftFoot): tangga sudah turun 2*RUNG*0.05 = 0.10*RUNG -> m=1 => 48 - 3.2 = 44.8 cm
const FOOT_TOP_Y = Y0 + 1 * RUNG - 0.10 * RUNG;

const ankleYRest = rest.leftFoot.wp.y;
const toeJointY = rest.leftToes.wp.y;
const BALL_Z = rest.leftToes.wp.z - rest.leftFoot.wp.z; // ~13.3 cm dari pergelangan ke bola kaki
const BALL_Y = toeJointY - ankleYRest;                  // ~-9.1 cm dari pergelangan ke sendi MTP

const UA_LEN = rest.leftLowerArm.p.length() * B.leftLowerArm.parent.getWorldScale(V()).y;
const FA_LEN = rest.leftHand.p.length() * B.leftHand.parent.getWorldScale(V()).y;
const ARM_MAX = (UA_LEN + FA_LEN) * 0.994;

// Basis overhand grip tangan menggenggam palang horizontal (+X):
// telapak (+Z) menekan rata ke bawah-depan palang, jari (+Y) melengkung membungkus bagian atas palang, ibu jari ke dalam!
const Q_GRIP_HAND = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(X.clone(), V(0, 0.28, 0.96).normalize(), V(0, -0.96, 0.28).normalize())
);

// Lintasan vertikal tangan (y, z dunia; pusat pergelangan mundur ~6.5 cm agar pusat telapak & jari tepat menggenggam palang di WALL_Z)
function handTraj(q) {
  const grabZ = WALL_Z - 6.5 * k;
  const grabYTop = HAND_TOP_Y - 1.0 * k;
  if (q < STANCE) {
    return { y: grabYTop - SPEED_Y * T * q, z: grabZ, stance: true, u: 0 };
  }
  const u = (q - STANCE) / (1 - STANCE);
  const y0 = grabYTop - SPEED_Y * T * STANCE, y1 = grabYTop;
  const m = -SPEED_Y * T * (1 - STANCE);
  const u2 = u * u, u3 = u2 * u;
  const y = (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * m;
  const z = grabZ - 7.5 * k * Math.sin(Math.PI * u) ** 1.3; // menarik tangan sedikit mundur agar bebas melewati palang
  return { y, z, stance: false, u };
}

// Lintasan vertikal kaki (bola kaki berpijak tepat di atas palang y = FOOT_TOP_Y - SPEED_Y*T*q, z = WALL_Z)
function footTraj(q) {
  // Posisi pergelangan relatif terhadap bola kaki yang berpijak di (WALL_Z, rungY)
  function ankleFromBall(rungY, pitchDeg) {
    const a = rad(pitchDeg), y = -BALL_Y, z = -BALL_Z;
    return {
      y: rungY + y * Math.cos(a) + z * Math.sin(a),
      z: WALL_Z + z * Math.cos(a) - y * Math.sin(a),
      pitch: pitchDeg,
    };
  }
  if (q < STANCE) {
    const rungY = FOOT_TOP_Y - SPEED_Y * T * q;
    // Sedikit dorongan ujung kaki (-16°) di 20% akhir fase tumpu sebelum lepas
    const pushU = clamp((q - STANCE * 0.78) / (STANCE * 0.22), 0, 1);
    const pitch = -16 * smooth(pushU);
    return { ...ankleFromBall(rungY, pitch), rungY, stance: true, u: 0 };
  }
  const u = (q - STANCE) / (1 - STANCE);
  const a0 = ankleFromBall(FOOT_TOP_Y - SPEED_Y * T * STANCE, -16);
  const a1 = ankleFromBall(FOOT_TOP_Y, 0);
  const m = -SPEED_Y * T * (1 - STANCE);
  const u2 = u * u, u3 = u2 * u;
  const y = (2 * u3 - 3 * u2 + 1) * a0.y + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * a1.y + (u3 - u2) * m;
  // Kaki ditarik mundur 11 cm selama melangkah naik agar ujung jari bebas melewati anak tangga di tengah!
  const z = lerp(a0.z, a1.z, smooth(u)) - 11.5 * k * Math.sin(Math.PI * u) ** 1.25;
  const pitch = lerp(-16, 4, Math.sin(Math.PI * u)) * (1 - u) + lerp(-8, 0, u) * u;
  return { y, z, pitch, rungY: null, stance: false, u };
}

// IK 2-tulang lengan memanjat (siku mengarah ke bawah-belakang-sedikit luar, telapak overhand grip)
function solveClimbArm(side, sx, wristWorld, tr) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U);
  const diff = wristWorld.clone().sub(sh);
  const dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * k, ARM_MAX);
  const dir = diff.clone().normalize();

  // Pole siku: bawah, belakang, dan rapat alami (tidak melebar keluar tiang tangga)
  const poleDir = V(sx * 0.32, -0.76, -0.56).normalize();
  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize();
  const fDir = wristClamped.clone().sub(elbowPos).normalize();

  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  hinge.normalize();

  const uX = uDir.clone().cross(hinge).normalize();
  const uZ = uX.clone().cross(uDir).normalize();
  setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));

  // Lengan bawah terpronasi halus sehingga punggung tangan menghadap ke belakang-atas & selaras overhand grip
  const desiredPalm = V(0, -0.45, 0.89).normalize();
  const fX = fDir.clone().cross(desiredPalm).normalize();
  const fZ = fX.clone().cross(fDir).normalize();
  setWorld(E, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ)));

  // Pergelangan tangan & 30 tulang jari dinamis: menggenggam erat palang (barGrip) saat menempel,
  // lalu membuka alami (openReach) + pergelangan rileks saat melepas & meraih palang di atas!
  const swingAlpha = tr.stance ? 0 : Math.sin(Math.PI * tr.u);
  setWorld(H, Q_GRIP_HAND);
  if (swingAlpha > 1e-4) {
    bendWrist(side, -16 * swingAlpha, -5 * swingAlpha, 0);
  }
  setHandBlend(side, 'barGrip', 'openReach', smooth(swingAlpha));

  return { miss: wp(H).distanceTo(wristWorld), elbowDeg: deg(uDir.angleTo(fDir)) };
}

function setTorso(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p);
  const s = Math.sin(2 * Math.PI * p);

  // Weight shift lateral ke sisi kaki penopang + sedikit tarikan maju-mundur saat meraih palang
  const swayX = -3.8 * k * Math.sin(2 * Math.PI * (p - 0.08));
  const heaveZ = -1.2 * k * Math.cos(4 * Math.PI * p);
  const hipWorld = V(swayX, hipY, heaveZ);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Badan condong ringan ke arah tangga (+7°), pinggul memutar & miring mengikuti kaki yang melangkah tinggi
  const hipYaw = 6.5 * c;
  const hipRoll = -4.5 * s;
  turn('hips', X, 3.0);
  turn('hips', Y, hipYaw);
  turn('hips', Z, hipRoll);

  // Bahu berputar berlawanan untuk menjangkau palang tinggi (tangan kiri naik saat p=0 -> bahu kiri maju & terangkat!)
  const shoulderCounterYaw = -12.0 * c;
  const chestRoll = 7.5 * s;
  turn('spine', X, 2.5);  turn('spine', Y, shoulderCounterYaw * 0.30);  turn('spine', Z, chestRoll * 0.30);
  turn('spine1', X, 2.0); turn('spine1', Y, shoulderCounterYaw * 0.35); turn('spine1', Z, chestRoll * 0.35);
  turn('spine2', X, 1.5); turn('spine2', Y, shoulderCounterYaw * 0.35); turn('spine2', Z, chestRoll * 0.35);

  // Kepala menengadah melihat anak tangga di atas (-34° pitch) + sedikit melirik ke tangan yang meraih!
  const headYaw = -(hipYaw + shoulderCounterYaw) * 0.45 - 6.0 * c;
  turn('neck', X, -16); turn('neck', Y, headYaw * 0.45);
  turn('head', X, -18); turn('head', Y, headYaw * 0.55);

  // Clavicle bahu terangkat & maju saat tangan meraih anak tangga atas, lalu menarik turun saat mengangkat tubuh!
  for (const [side, key] of [['left', 'leftHand'], ['right', 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = handTraj(q);
    // Normalisasi tinggi tangan (-1 di bawah dada, +1 di jangkauan atas)
    const hNorm = clamp((tr.y - (HAND_TOP_Y - 22 * k)) / (22 * k), -1, 1);
    setClavicle(side, 4.0 + 10.0 * hNorm, 2.5 + 5.5 * hNorm);
  }
  rig.obj.updateMatrixWorld(true);
}

// ---------- praproses tinggi pinggul agar kedua tangan & kedua kaki 100% terjangkau ----------
let hipYArr = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  // Ayunan vertikal halus 2 puncak per siklus (mengikuti dorongan kaki)
  let y = HIP_Y_BASE + 1.8 * k * Math.sin(4 * Math.PI * (p - 0.15));
  setTorso(p, y);
  // Batas atas dari jangkauan kaki (jangan sampai kaki penopang tidak sampai ke palang bawah)
  for (const [side, sx, key] of [['left', 1, 'leftFoot'], ['right', -1, 'rightFoot']]) {
    const tr = footTraj(mod(p + LIMB_OFF[key]));
    const ft = V(sx * FOOT_X, tr.y, tr.z);
    const h = wp(side + 'UpperLeg');
    const maxR = (rig.L1 + rig.L2) * 0.992;
    const flat = Math.hypot(ft.x - h.x, ft.z - h.z);
    const room = Math.sqrt(Math.max(maxR * maxR - flat * flat, 0));
    y = Math.min(y, y - (h.y - ft.y - room));
  }
  // Batas bawah dari jangkauan tangan atas (jangan sampai bahu terlalu rendah untuk meraih palang atas)
  setTorso(p, y);
  for (const [side, sx, key] of [['left', 1, 'leftHand'], ['right', -1, 'rightHand']]) {
    const tr = handTraj(mod(p + LIMB_OFF[key]));
    const ht = V(sx * HAND_X, tr.y, tr.z);
    const sh = wp(side + 'UpperArm');
    const flat = Math.hypot(ht.x - sh.x, ht.z - sh.z);
    const room = Math.sqrt(Math.max(ARM_MAX * ARM_MAX - flat * flat, 0));
    y = Math.max(y, y + (ht.y - sh.y - room));
  }
  hipYArr.push(y);
}
for (let pass = 0; pass < 3; pass++) {
  hipYArr = hipYArr.map((_, i) => (hipYArr[(i + N - 1) % N] + 2 * hipYArr[i] + hipYArr[(i + 1) % N]) / 4);
}

// ---------- rekam klip + verifikasi lengkap ----------
const rec = recorder(rig, FPS);
const contact = { leftHand: [], rightHand: [], leftFoot: [], rightFoot: [] };
const knees = [], elbows = [];
let maxArmMiss = 0, maxLegMiss = 0, maxKneeZ = -1e9;
const frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));
const shotLabels = ['LH-GRAB', 'RF-STEP', 'RH-REACH', 'LF-LIFT', 'RH-GRAB', 'LF-STEP', 'LH-REACH', 'RF-LIFT'];

for (let i = 0; i <= N; i++) {
  const p = mod(i / N);
  setTorso(p, hipYArr[i % N]);

  for (const [side, sx, key] of [['left', 1, 'leftHand'], ['right', -1, 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = handTraj(q);
    const wt = V(sx * HAND_X, tr.y, tr.z);
    const res = solveClimbArm(side, sx, wt, tr);
    maxArmMiss = Math.max(maxArmMiss, res.miss);
    elbows.push(res.elbowDeg);
    const actual = wp(side + 'Hand');
    contact[key].push({ q, y: actual.y, z: actual.z, stance: tr.stance });
  }

  for (const [side, sx, key] of [['left', 1, 'leftFoot'], ['right', -1, 'rightFoot']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = footTraj(q);
    const ft = V(sx * FOOT_X, tr.y, tr.z);
    // Pole lutut terbuka sedang (~32°) — terlihat natural dan menjaga tempurung lutut tetap bersih di belakang bidang anak tangga!
    const kneePole = V(sx * 0.54, 0.12, 0.83).normalize();
    const miss = leg(side, ft, kneePole);
    maxLegMiss = Math.max(maxLegMiss, miss);

    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -tr.pitch).multiply(rest[F].wq));
    if (tr.pitch < 0 && tr.stance) {
      rig.obj.updateMatrixWorld(true);
      setWorld(toe, rest[toe].wq); // jari tetap datar menekan anak tangga saat mendorong
    }
    rig.obj.updateMatrixWorld(true);

    const h = wp(side + 'UpperLeg'), kn = wp(side + 'LowerLeg'), an = wp(F);
    knees.push(deg(kn.clone().sub(h).angleTo(an.clone().sub(kn))));
    maxKneeZ = Math.max(maxKneeZ, kn.z);

    // Lacak posisi bola kaki di anak tangga
    const localBall = V(0, BALL_Y, BALL_Z).applyQuaternion(rest[F].wq.clone().invert());
    const ballWorld = B[F].localToWorld(localBall.divide(B[F].getWorldScale(V())));
    contact[key].push({ q, y: ballWorld.y, z: ballWorld.z, stance: tr.stance });
  }

  rec.push(i);

  if (i < N && shotIndices.includes(i)) {
    const m = rig.mesh();
    const idx = shotIndices.indexOf(i);
    frames.push({ tris: m, cz: 14 * k, t: +(i / FPS).toFixed(2), label: shotLabels[idx] });
  }
}

const ladder = { z: +WALL_Z.toFixed(1), rungSpacing: +RUNG.toFixed(1), halfWidth: +LADDER_HALF_W.toFixed(1), y0: +Y0.toFixed(1) };

rec.save('clips/climb.json', {
  name: 'climb',
  duration: +T.toFixed(4),
  loop: true,
  params: {
    speedCmPerS: 0,
    climbSpeedCmPerS: +SPEED_Y.toFixed(1),
    rungSpacingCm: +RUNG.toFixed(1),
    stance: STANCE,
  },
  props: { ladder },
});

// Cek slip vertikal tangan & kaki terhadap laju turun anak tangga (-SPEED_Y / FPS)
let maxHandSlip = 0, maxFootSlip = 0;
for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
  for (let i = 1; i <= N; i++) {
    const a = contact[key][i - 1], b = contact[key][i];
    if (a.stance && b.stance && a.q < b.q) {
      const sl = Math.abs(b.y - a.y + SPEED_Y / FPS);
      if (key.endsWith('Hand')) maxHandSlip = Math.max(maxHandSlip, sl);
      else maxFootSlip = Math.max(maxFootSlip, sl);
    }
  }
}

const saved = JSON.parse(readFileSync('clips/climb.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());

const report = {
  climbSpeedMps: +(SPEED_Y / 100).toFixed(2),
  rungSpacingCm: +RUNG.toFixed(1),
  maxHandSlipCmPerFrame: +maxHandSlip.toFixed(3),
  maxFootSlipCmPerFrame: +maxFootSlip.toFixed(3),
  maxArmIkMissCm: +maxArmMiss.toFixed(2),
  maxLegIkMissCm: +maxLegMiss.toFixed(2),
  kneeClearanceFromLadderCm: +(WALL_Z - maxKneeZ).toFixed(1),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  loopClosed,
};
report.pass =
  report.maxHandSlipCmPerFrame < 1 &&
  report.maxFootSlipCmPerFrame < 1 &&
  report.maxArmIkMissCm < 1 &&
  report.maxLegIkMissCm < 1 &&
  report.kneeClearanceFromLadderCm > -1.0 &&
  report.loopClosed;

writeFileSync('report-climb.json', JSON.stringify(report, null, 2));
console.log(report);
writeFileSync('frames.json', JSON.stringify({ bench: null, ladder, climbSpeed: +SPEED_Y.toFixed(2), layout: 'tall', views: ['side', 'back34'], frames }));
