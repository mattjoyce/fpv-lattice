// flight/air75-tune.js
var AIR75_PID_TUNE = `
set gyro_lpf1_static_hz = 0
set gyro_lpf2_static_hz = 550
set dyn_notch_count = 2
set dyn_notch_q = 450
set dyn_notch_max_hz = 500
set gyro_lpf1_dyn_min_hz = 0
set gyro_lpf1_dyn_max_hz = 550
set dshot_bidir = ON
set motor_poles = 12
set simplified_gyro_filter_multiplier = 110
set anti_gravity_gain = 60
set throttle_boost = 0
set p_pitch = 33
set i_pitch = 59
set d_pitch = 21
set f_pitch = 35
set p_roll = 33
set i_roll = 60
set d_roll = 21
set f_roll = 35
set p_yaw = 33
set i_yaw = 60
set f_yaw = 35
set d_max_roll = 23
set d_max_pitch = 24
set d_max_gain = 35
set auto_profile_cell_count = 1
set feedforward_jitter_factor = 5
set simplified_master_multiplier = 75
set simplified_d_gain = 95
set simplified_d_max_gain = 35
set simplified_feedforward_gain = 40
set simplified_pitch_d_gain = 90
set simplified_pitch_pi_gain = 95
set tpa_rate = 60
set tpa_breakpoint = 1220
`;

// flight/rates.js
var RATE_AXES = ["roll", "pitch", "yaw"];
var RATE_FIELDS = ["rc_rate", "srate", "expo"];
var RATE_KEYS = RATE_AXES.flatMap((axis) => RATE_FIELDS.map((field) => axis + "_" + field));
var RATE_LIMIT = 1998;
var AIR75_RATES = Object.freeze({
  type: "ACTUAL",
  roll_rc_rate: 7,
  roll_srate: 75,
  roll_expo: 10,
  pitch_rc_rate: 7,
  pitch_srate: 75,
  pitch_expo: 10,
  yaw_rc_rate: 7,
  yaw_srate: 70,
  yaw_expo: 5
});
function rateBounds(type, field) {
  if (field === "expo")
    return [0, 100];
  if (field === "rc_rate")
    return type === "ACTUAL" ? [1, 200] : [1, 255];
  return type === "ACTUAL" ? [0, 200] : [0, 100];
}
function rateValue(v, fallback, type, field) {
  const [min, max] = rateBounds(type, field);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : fallback;
}
function normalRates(values) {
  const type = values?.type === "ACTUAL" ? "ACTUAL" : "BETAFLIGHT", profile = { type };
  for (const axis of RATE_AXES)
    for (const field of RATE_FIELDS) {
      const key = axis + "_" + field, fallback = type === "ACTUAL" ? AIR75_RATES[key] : { rc_rate: 80, srate: 60, expo: 20 }[field];
      profile[key] = rateValue(values?.[key], fallback, type, field);
    }
  return profile;
}
function ratesCLI(profile) {
  return ["set rates_type = " + profile.type, ...RATE_KEYS.map((k) => "set " + k + " = " + profile[k])].join(`
`) + `
`;
}
function bfRate(x, rc, sr, ex) {
  const a = Math.abs(x), command = x * (1 - ex) + x * a * a * a * ex;
  const rcRate = rc + 14.54 * Math.max(0, rc - 2);
  return limitRate(200 * rcRate * command * (1 / Math.max(0.01, 1 - a * sr)));
}
function limitRate(rate) {
  return Math.max(-RATE_LIMIT, Math.min(RATE_LIMIT, rate));
}
function rateAt(x, profile, axis) {
  const rc = profile[axis + "_rc_rate"], max = profile[axis + "_srate"], expo = profile[axis + "_expo"] / 100;
  if (profile.type === "BETAFLIGHT")
    return bfRate(x, rc / 100, max / 100, expo);
  const centre = rc * 10, movement = Math.max(0, max * 10 - centre);
  return limitRate(x * centre + movement * Math.abs(x) * (x ** 5 * expo + x * (1 - expo)));
}

// flight/bfcore.js
var STATE_DOUBLES = 20;
var AIRFRAMES = {
  "5in": { id: 0, rpmFull: 26000, tune: null, arm: 0.0777817, armZ: 0.02, hull: { width: 0.25, height: 0.08 } },
  air75: { id: 2, rpmFull: 51955, tune: AIR75_PID_TUNE, arm: 0.0265165, armZ: 0.007, hull: { width: 0.1, height: 0.05 } }
};
var GROUND_MU = 0.6;
var GROUND_E = 0;
var CRASH_SINK = 6;
var CRASH_SPEED = 9;
var CRASH_TILT = 0.35;
var CRASH_TILT_SPEED = 2;
var SLOPE_H = 0.2;
var GROUND_NEAR = 20;
var SLOPE_MAX = 1;
var WALL_MU = 0.3;
var RESTITUTION = 0.2;
var STRIKE_MAX = 0.28;
var STRIKE_SPEED = 12;
var UPSIDE_DOWN_T = 1.5;
var TURTLE_AIR_T = 0.15;
var OMEGA_MAX = 150;
var REALISM = [["bfWash", 8], ["bfThrust", 1 | 32 | 64], ["bfPack", 16], ["bfGround", 4]];
function realismMask(p) {
  let m = 0;
  for (const [k, b] of REALISM)
    if (+p[k])
      m |= b;
  return m;
}
var JUMP = 1;
var EPS = 0.000000001;
function toTheirs(x, y, z) {
  return [-z, -x, y];
}
function toOurs(X, Y, Z) {
  return [-Y, Z, -X];
}
function rot(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3], tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
function qnorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
var clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function createBfCore(e) {
  if (typeof e?.sim_abi_version !== "function" || e.sim_abi_version() !== 1)
    throw new Error("bfcore: not a version 1 sim module");
  const stPtr = e.malloc(STATE_DOUBLES * 8);
  let key = null, tMs = 0, acc = 0, frame = AIRFRAMES["5in"];
  let groundOn = false, grounded = false, airT = 0, stillT = 0, turtle = false, turtleDone = false, diverged = false;
  const last = { pos: [0, 0, 0], vel: [0, 0, 0], q: [0, 0, 0, 1], omega: [0, 0, 0], thrust: 0 };
  const raw = () => {
    e.sim_state(stPtr);
    return new Float64Array(e.memory.buffer, stPtr, STATE_DOUBLES);
  };
  function init(text) {
    const p = e.malloc(text.length + 1), bytes = new Uint8Array(e.memory.buffer, p, text.length);
    for (let i = 0;i < text.length; i++)
      bytes[i] = text.charCodeAt(i) & 127;
    const rc = e.sim_init(p, text.length);
    e.free(p);
    if (rc !== 0)
      throw new Error("bfcore: sim_init failed, code " + rc);
  }
  function configure(p) {
    const rates = p.rateProfile;
    const mask = realismMask(p), k = [frame.id, ...Object.values(rates), p.grav, p.drag, mask].join("|");
    if (k === key)
      return false;
    if (e.sim_set_airframe(frame.id) !== 0)
      throw new Error("bfcore: this module has no airframe " + frame.id);
    init((frame.tune || "") + ratesCLI(rates));
    e.sim_set_gravity(clamp(p.grav ?? 1, 0.5, 2));
    e.sim_set_air(clamp(p.drag ?? 1, 0.5, 2));
    if (e.sim_set_realism(mask) !== 0)
      throw new Error("bfcore: the module refused realism " + mask);
    key = k;
    tMs = 0;
    acc = 0;
    last.thrust = -1;
    return true;
  }
  function sync(s) {
    const dp = Math.hypot(s.pos[0] - last.pos[0], s.pos[1] - last.pos[1], s.pos[2] - last.pos[2]);
    const dq = Math.abs(s.q[0] - last.q[0]) + Math.abs(s.q[1] - last.q[1]) + Math.abs(s.q[2] - last.q[2]) + Math.abs(s.q[3] - last.q[3]);
    const dv = Math.hypot(s.vel[0] - last.vel[0], s.vel[1] - last.vel[1], s.vel[2] - last.vel[2]);
    const dw = Math.hypot(s.omega[0] - last.omega[0], s.omega[1] - last.omega[1], s.omega[2] - last.omega[2]);
    const reset = last.thrust < 0 || dp > JUMP || s.thrust === 0 && last.thrust > 0;
    if (!reset && dp < EPS && dq < EPS && dv < EPS && dw < EPS)
      return;
    if (reset) {
      e.sim_reset();
      tMs = 0;
      acc = 0;
      grounded = false;
      stillT = 0;
      setTurtle(false);
    }
    const P = toTheirs(s.pos[0], s.pos[1], s.pos[2]), Q = qnorm(s.q), V = toTheirs(Q[0], Q[1], Q[2]);
    e.sim_set_pose(P[0], P[1], P[2], Q[3], V[0], V[1], V[2]);
    if (reset || dv > EPS || dw > EPS) {
      e.sim_rest();
      const u = toTheirs(s.vel[0], s.vel[1], s.vel[2]), L = Math.hypot(u[0], u[1], u[2]);
      if (L > EPS)
        e.sim_contact_at(u[0] / L, u[1] / L, u[2] / L, 0, 0, P[0], P[1], P[2], u[0], u[1], u[2], 0, 0, 0);
    }
  }
  function read(s) {
    const r = raw();
    const p = toOurs(r[1], r[2], r[3]), v = toOurs(r[4], r[5], r[6]), qv = toOurs(r[8], r[9], r[10]), w = toOurs(r[11], r[12], r[13]);
    s.pos[0] = p[0];
    s.pos[1] = p[1];
    s.pos[2] = p[2];
    s.vel[0] = v[0];
    s.vel[1] = v[1];
    s.vel[2] = v[2];
    s.q = [qv[0], qv[1], qv[2], r[7]];
    s.omega[0] = w[0];
    s.omega[1] = w[1];
    s.omega[2] = w[2];
    let m = 0;
    for (let i = 14;i < 18; i++)
      m += r[i] * r[i];
    s.thrust = Math.min(1, m / 4 / (frame.rpmFull * frame.rpmFull));
  }
  function remember(s) {
    for (let i = 0;i < 3; i++) {
      last.pos[i] = s.pos[i];
      last.vel[i] = s.vel[i];
      last.omega[i] = s.omega[i];
    }
    last.q = s.q.slice();
    last.thrust = s.thrust;
  }
  function setTurtle(on) {
    if (on === turtle)
      return;
    turtle = on;
    if (on) {
      e.sim_set_crashflip(1);
      e.sim_set_crashflip(0);
      e.sim_set_crashflip(1);
    } else {
      e.sim_set_crashflip(0);
      e.sim_set_crashflip(1);
      e.sim_set_crashflip(0);
    }
  }
  function setGround(groundY, x, y, z) {
    const gy = groundY(x, z);
    if (y - gy > GROUND_NEAR) {
      if (groundOn) {
        e.sim_set_ground(0, 0, 0, 1, 0, 0, 0, GROUND_MU, GROUND_E);
        groundOn = false;
      }
      return [0, 0, 1];
    }
    groundOn = true;
    let gx = (groundY(x + SLOPE_H, z) - groundY(x - SLOPE_H, z)) / (2 * SLOPE_H), gz = (groundY(x, z + SLOPE_H) - groundY(x, z - SLOPE_H)) / (2 * SLOPE_H);
    if (!(Math.abs(gx) <= SLOPE_MAX && Math.abs(gz) <= SLOPE_MAX))
      gx = gz = 0;
    const L = Math.hypot(gx, 1, gz), n = toTheirs(-gx / L, 1 / L, -gz / L), P = toTheirs(x, gy, z);
    e.sim_set_ground(1, n[0], n[1], n[2], P[0], P[1], P[2], GROUND_MU, GROUND_E);
    return n;
  }
  function step(s, inp, p, groundY, dt, blocked) {
    configure(p);
    sync(s);
    diverged = false;
    const n0 = setGround(groundY, s.pos[0], s.pos[1], s.pos[2]), gy0 = groundY(s.pos[0], s.pos[2]);
    acc += dt * 1000;
    const n = Math.floor(acc + 0.000001);
    acc -= n;
    const roll = clamp(inp.roll, -1, 1), pitch = -clamp(inp.pitch, -1, 1), yaw = clamp(inp.yaw, -1, 1), thr = clamp(inp.thr, 0, 1);
    let ev = null, r = raw();
    for (let i = 0;i < n; i++) {
      const vx = r[4], vy = r[5], vz = r[6], qx = r[8], qy = r[9], qz = r[10], qw = r[7];
      e.sim_input(tMs / 1000, roll, pitch, yaw, thr);
      e.sim_step(1);
      tMs++;
      const gc = e.sim_ground_contacts() > 0;
      r = raw();
      if (gc && !grounded && !ev) {
        const sp2 = Math.hypot(vx, vy, vz), sink = -(vx * n0[0] + vy * n0[1] + vz * n0[2]);
        const bz = [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)], upN = bz[0] * n0[0] + bz[1] * n0[1] + bz[2] * n0[2];
        if (sink > CRASH_SINK || upN < CRASH_TILT && sp2 > CRASH_TILT_SPEED || sp2 > CRASH_SPEED)
          ev = "crash";
      }
      grounded = gc;
      if (gc)
        airT = 0;
      else
        airT += 0.001;
    }
    read(s);
    const w = Math.hypot(s.omega[0], s.omega[1], s.omega[2]);
    if (!(w < OMEGA_MAX) || !isFinite(s.pos[0] + s.pos[1] + s.pos[2] + s.vel[0] + s.vel[1] + s.vel[2])) {
      for (let i = 0;i < 3; i++) {
        s.pos[i] = last.pos[i];
        s.vel[i] = 0;
        s.omega[i] = 0;
      }
      s.q = last.q.slice();
      s.thrust = 0;
      last.thrust = -1;
      diverged = true;
      setTurtle(false);
      return "crash";
    }
    const top = gy0 + p.ceiling;
    if (s.pos[1] > top) {
      const P = toTheirs(s.pos[0], top, s.pos[2]), Q = qnorm(s.q), V = toTheirs(Q[0], Q[1], Q[2]);
      e.sim_set_pose(P[0], P[1], P[2], Q[3], V[0], V[1], V[2]);
      e.sim_contact_at(0, 0, -1, 0, 0, P[0], P[1], P[2], 0, 0, 0, 0, 0, 0);
      read(s);
    }
    remember(s);
    const up = rot(s.q, [0, 1, 0]), upright = up[0] * -n0[1] + up[1] * n0[2] + up[2] * -n0[0];
    if (!inp.turtle)
      turtleDone = false;
    if (turtle && upright > 0.9)
      turtleDone = true;
    setTurtle(!!inp.turtle && !turtleDone && airT < TURTLE_AIR_T && (turtle || upright < 0.5));
    const sp = Math.hypot(s.vel[0], s.vel[1], s.vel[2]);
    stillT = grounded && upright < 0.5 && sp < 0.3 && !turtle ? stillT + dt : 0;
    if (stillT > UPSIDE_DOWN_T && p.afterCrash !== "turtle") {
      stillT = 0;
      ev = "crash";
    }
    if (blocked && blocked(s.pos[0], s.pos[1], s.pos[2]))
      return "crash";
    return ev;
  }
  function knock(s, nx, ny, nz, vn) {
    sync(s);
    const Q = qnorm(s.q), qT = toTheirs(Q[0], Q[1], Q[2]), qq = [qT[0], qT[1], qT[2], Q[3]], nT = toTheirs(nx, ny, nz), P = toTheirs(s.pos[0], s.pos[1], s.pos[2]);
    const discs = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => rot(qq, [a * frame.arm, b * frame.arm, frame.armZ]));
    const d = discs.map((r) => r[0] * nT[0] + r[1] * nT[1] + r[2] * nT[2]), dmin = Math.min(...d), tol = 0.25 * frame.arm;
    const arm = [0, 0, 0];
    let k = 0;
    discs.forEach((r, i) => {
      if (d[i] < dmin + tol) {
        arm[0] += r[0];
        arm[1] += r[1];
        arm[2] += r[2];
        k++;
      }
    });
    e.sim_contact_at(nT[0], nT[1], nT[2], RESTITUTION, WALL_MU, P[0], P[1], P[2], 0, 0, 0, arm[0] / k, arm[1] / k, arm[2] / k);
    if (vn > 0)
      e.sim_prop_strike(STRIKE_MAX * Math.min(1, vn / STRIKE_SPEED));
    read(s);
    remember(s);
  }
  function telemetry() {
    const r = raw();
    return { rpm: [r[14], r[15], r[16], r[17]], volts: r[18], amps: r[19] };
  }
  function airframe(name) {
    const f = AIRFRAMES[name];
    if (!f)
      throw new Error("bfcore: no airframe " + name);
    if (f !== frame) {
      frame = f;
      key = null;
    }
    return api;
  }
  const hullOf = (name) => AIRFRAMES[name]?.hull ?? null;
  const api = {
    step,
    configure,
    telemetry,
    airframe,
    hullOf,
    knock,
    get hull() {
      return frame.hull;
    },
    get turtle() {
      return turtle;
    },
    get diverged() {
      return diverged;
    },
    get grounded() {
      return grounded;
    }
  };
  return api;
}

// web/rules.js
var PENALTY = 2;

// web/shape.js
function startRing({ start, cell, cube }) {
  const s = Math.min(1, Math.min(...cell ?? [cube]) / 4), r = 2.5 * s;
  return { x: start.x, y: r + 0.6 * s, z: start.z, r, h: start.h };
}

// flight/touch.ts
var TOUCH_VN = 2;
var KNOCK_VN = 4;
var TILT_EASY = 15;
var TOUCH_TILT = 35;
var CRASH_TILT2 = 60;
var PUSH_CLEAR = 0.02;
var TOUCH_QUIET = 0.4;
var TOUCH = 1;
var KNOCK = 2;
var CRASH = 3;
function tiltEase(tilt) {
  const t = Math.min(1, Math.max(0, (tilt - TILT_EASY) / (CRASH_TILT2 - TILT_EASY)));
  return 1 - t * t * (3 - 2 * t);
}
function touchLimits(tilt) {
  if (!(tilt < CRASH_TILT2))
    return [0, 0];
  const e = tiltEase(tilt);
  return [tilt < TOUCH_TILT ? TOUCH_VN * e : 0, KNOCK_VN * e];
}
function touchClass(vn, tilt) {
  const [touch, knock] = touchLimits(tilt), v = Math.max(0, vn);
  if (v < touch)
    return TOUCH;
  if (v < knock)
    return KNOCK;
  return CRASH;
}

// flight/hull.ts
var SOLID_PAD = 0.5;
function discSupport(radius, halfHeight, dot) {
  const d = Math.min(1, Math.abs(dot));
  return radius * Math.sqrt(1 - d * d) + halfHeight * d;
}
function discHull({ width, height }, up = [0, 1, 0]) {
  const radius = Math.min(SOLID_PAD, width / 2), halfHeight = height / 2;
  const vertical = discSupport(radius, halfHeight, up[1]);
  const plan = discSupport(radius, halfHeight, Math.min(Math.hypot(up[0], up[2]), halfHeight / Math.hypot(radius, halfHeight) || 0));
  return { radius, halfHeight, up, vertical, plan };
}
function hullPad(hull, nx, nz) {
  return discSupport(hull.radius, hull.halfHeight, nx * hull.up[0] + nz * hull.up[2]);
}

// flight/boxes.ts
var ROOF_EPS = 0.01;
function inFootprint(f, x, z) {
  for (let i = 0, k = f.length;i < k; i++) {
    const a = f[i], c = f[(i + 1) % k];
    if ((c[0] - a[0]) * (z - a[1]) - (c[1] - a[1]) * (x - a[0]) < 0)
      return false;
  }
  return true;
}
function footprintDist(f, x, z) {
  if (inFootprint(f, x, z))
    return 0;
  let best = Infinity;
  for (let i = 0, k = f.length;i < k; i++) {
    const a = f[i], c = f[(i + 1) % k], ex = c[0] - a[0], ez = c[1] - a[1], L2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / L2));
    best = Math.min(best, Math.hypot(x - a[0] - ex * t, z - a[1] - ez * t));
  }
  return best;
}
var HIT_WALL = 1;
var HIT_CEILING = 2;
var HIT_TOP = 3;
function boxOut(b, x, z) {
  const dx = x - b[0], dz = z - b[1];
  return [Math.abs(dx * b[4] + dz * b[5]) - b[2], Math.abs(dz * b[4] - dx * b[5]) - b[3]];
}
function inBox(b, x, z) {
  const o = boxOut(b, x, z);
  return o[0] <= 0 && o[1] <= 0;
}
function boxDist(b, x, z) {
  const o = boxOut(b, x, z);
  return Math.hypot(Math.max(0, o[0]), Math.max(0, o[1]));
}
function padEntry(f, x0, z0, x, z, pad) {
  if (footprintDist(f, x0, z0) <= pad)
    return null;
  const dx = x - x0, dz = z - z0, A = dx * dx + dz * dz;
  if (A < 0.000000000000000001)
    return null;
  let best = null;
  for (let i = 0, k = f.length;i < k; i++) {
    const a = f[i], c = f[(i + 1) % k], sx = c[0] - a[0], sz = c[1] - a[1], L2 = sx * sx + sz * sz;
    if (L2 < 0.000000000000000001)
      continue;
    const L = Math.sqrt(L2), nx = sz / L, nz = -sx / L, dn = dx * nx + dz * nz;
    if (dn < 0) {
      const t = ((x0 - a[0]) * nx + (z0 - a[1]) * nz - pad) / -dn, s = ((x0 + dx * t - a[0]) * sx + (z0 + dz * t - a[1]) * sz) / L2;
      if (t >= 0 && t <= 1 && s >= 0 && s <= 1 && (!best || t < best[0]))
        best = [t, a[0] + sx * s, a[1] + sz * s, nx, nz];
    }
    const ox = x0 - a[0], oz = z0 - a[1], B = ox * dx + oz * dz, disc = B * B - A * (ox * ox + oz * oz - pad * pad);
    if (B < 0 && disc >= 0) {
      const t = (-B - Math.sqrt(disc)) / A;
      if (t >= 0 && t <= 1 && (!best || t < best[0])) {
        const cx = ox + dx * t, cz = oz + dz * t, d = Math.hypot(cx, cz) || 1;
        best = [t, a[0], a[1], cx / d, cz / d];
      }
    }
  }
  return best;
}
function entryPush(e, x, y, z, out) {
  const [, qx, qz, nx, nz] = e, k = out - ((x - qx) * nx + (z - qz) * nz);
  return [nx, 0, nz, x + nx * k, y, z + nz * k];
}
function boxFootprint(b) {
  const c = b[4], s = b[5], at = (u, v) => [b[0] + u * c - v * s, b[1] + u * s + v * c];
  return [at(-b[2], -b[3]), at(b[2], -b[3]), at(b[2], b[3]), at(-b[2], b[3])];
}
function tiltedCorner(b, hull, clearance, x0, y0, z0, dx, dy, dz, enter, leave) {
  const [ux, uy, uz] = hull.up, h = Math.hypot(ux, uz);
  if (h < 0.000000000001)
    return null;
  const ax = uz / h, az = -ux / h, bx = uy * az, by = h, bz = -uy * ax;
  const S = Math.SQRT1_2, K = Math.SQRT2 - 1;
  const sides = [hull.up, [ax, 0, az], [bx, by, bz], [(ax + bx) * S, by * S, (az + bz) * S], [(ax - bx) * S, -by * S, (az - bz) * S]];
  const c = b[4], s = b[5], sx = x0 - b[0], sz = z0 - b[1], mid = (b[6] + b[7]) / 2;
  const clip = (x, y, z) => {
    const length = Math.hypot(x, y, z);
    if (length < 0.000000000001)
      return true;
    const nx = x / length, ny = y / length, nz = z / length;
    const a = Math.abs(nx * ax + nz * az), d = Math.abs(nx * bx + ny * by + nz * bz);
    const body = hull.radius * (Math.max(a, d) + K * Math.min(a, d)) + hull.halfHeight * Math.abs(nx * ux + ny * uy + nz * uz);
    const box = b[2] * Math.abs(nx * c + nz * s) + b[3] * Math.abs(nz * c - nx * s) + (b[7] - b[6]) / 2 * Math.abs(ny);
    const extent = box + body + clearance + 0.000000000001;
    const start = sx * nx + (y0 - mid) * ny + sz * nz, speed = dx * nx + dy * ny + dz * nz;
    if (speed === 0)
      return Math.abs(start) <= extent;
    const t0 = (-extent - start) / speed, t1 = (extent - start) / speed, near = Math.min(t0, t1);
    if (near > enter) {
      const sign = speed > 0 ? -1 : 1;
      enter = near;
      entry = { time: enter, normal: [sign * nx, sign * ny, sign * nz], plane: extent + sign * ny * mid };
    }
    leave = Math.min(leave, Math.max(t0, t1));
    return enter <= leave;
  };
  let entry = null;
  for (const [x, y, z] of sides) {
    if (!clip(x, y, z) || !clip(-s * y, s * x - c * z, c * y) || !clip(z, 0, -x) || !clip(-c * y, c * x + s * z, -s * y))
      return false;
  }
  return entry;
}
function boxSweep(boxes, x0, y0, z0, x, y, z, hull, landable, clearance = 0, allowExit = true) {
  const dx = x - x0, dy = y - y0, dz = z - z0, low = Math.min(y0, y), high = Math.max(y0, y);
  const plan = hull.plan + clearance, vertical = hull.vertical + clearance;
  let first = Infinity, result = null;
  boxesLoop:
    for (const b of boxes) {
      const bottom = b[6] - vertical, top = b[7] + vertical;
      if (high < bottom || low > top)
        continue;
      const overRoof = landable && y0 >= b[7] - ROOF_EPS;
      if (overRoof && (y >= b[7] - ROOF_EPS || inBox(b, x, z)))
        continue;
      const c = b[4], s = b[5], sx = x0 - b[0], sz = z0 - b[1];
      const px = b[2] + hullPad(hull, c, s) + clearance, pz = b[3] + hullPad(hull, -s, c) + clearance;
      const axes = [
        [sx * c + sz * s, dx * c + dz * s, -px, px, c, 0, s],
        [sz * c - sx * s, dz * c - dx * s, -pz, pz, -s, 0, c],
        [y0, dy, bottom, top, 0, 1, 0]
      ];
      let enter = 0, leave = 1, nearest = Infinity, nx = 0, ny = 0, nz = 0, plane = 0, inside = true;
      for (const [a, d, lo, hi, ax2, ay, az2] of axes) {
        if (a < lo || a > hi)
          inside = false;
        if (d === 0) {
          if (a < lo || a > hi)
            continue boxesLoop;
        } else {
          const t0 = (lo - a) / d, t1 = (hi - a) / d, near = Math.min(t0, t1);
          if (near > enter) {
            enter = near;
            const sign = d > 0 ? -1 : 1;
            nx = ax2 * sign;
            ny = ay * sign;
            nz = az2 * sign;
            plane = sign * (d > 0 ? lo : hi);
          }
          leave = Math.min(leave, Math.max(t0, t1));
          if (enter > leave || enter >= first)
            continue boxesLoop;
        }
        if (enter === 0) {
          const sign = a - lo < hi - a ? -1 : 1, depth = sign < 0 ? a - lo : hi - a;
          if (depth < nearest) {
            nearest = depth;
            nx = ax2 * sign;
            ny = ay * sign;
            nz = az2 * sign;
            plane = sign * (sign < 0 ? lo : hi);
          }
        }
      }
      const ax = x0 + dx * enter, az = z0 + dz * enter;
      if (boxDist(b, ax, az) > plan + 0.000000000001) {
        const edge = padEntry(boxFootprint(b), ax, az, x0 + dx * leave, z0 + dz * leave, plan);
        if (!edge)
          continue;
        enter += (leave - enter) * edge[0];
        if (enter >= first)
          continue;
        const [, qx, qz, ex, ez] = edge;
        nx = ex;
        ny = 0;
        nz = ez;
        plane = (qx - b[0]) * nx + (qz - b[1]) * nz + plan;
      }
      const corner = tiltedCorner(b, hull, clearance, x0, y0, z0, dx, dy, dz, enter, Math.min(leave, first));
      if (corner === false)
        continue;
      if (corner) {
        enter = corner.time;
        if (enter >= first || boxDist(b, x0 + dx * enter, z0 + dz * enter) > plan + 0.000000000001)
          continue;
        [nx, ny, nz] = corner.normal;
        plane = corner.plane;
      }
      if (inside && enter === 0) {
        const out = boxOut(b, x0, z0), dist = Math.hypot(Math.max(0, out[0]), Math.max(0, out[1]));
        if (dist > 0 && plan - dist < nearest) {
          nx = 0;
          nz = 0;
          ny = 0;
          if (out[0] > 0)
            nx = (sx * c + sz * s < 0 ? -1 : 1) * out[0] / dist;
          if (out[1] > 0)
            nz = (sz * c - sx * s < 0 ? -1 : 1) * out[1] / dist;
          const wx = nx * c - nz * s, wz = nx * s + nz * c;
          const edge = [0, x0 - dist * wx, z0 - dist * wz, wx, wz];
          const push = entryPush(edge, x, y, z, plan + PUSH_CLEAR);
          if (allowExit && dx * edge[3] + dz * edge[4] > plan - dist)
            continue;
          first = 0;
          result = { kind: HIT_WALL, push };
          break;
        }
        if (allowExit && dx * nx + dy * ny + dz * nz > nearest)
          continue;
      }
      const horizontalFace = Math.abs(ny) > Math.hypot(nx, nz);
      if (overRoof && horizontalFace && ny > 0 && dx === 0 && dz === 0)
        continue;
      const end = (x - b[0]) * nx + y * ny + (z - b[1]) * nz;
      const move = plane + PUSH_CLEAR - end;
      first = enter;
      result = { kind: horizontalFace ? ny < 0 ? HIT_CEILING : HIT_TOP : HIT_WALL, push: [nx, ny, nz, x + nx * move, y + ny * move, z + nz * move] };
      if (first === 0)
        break;
    }
  return result;
}
function boxContact(boxes, x0, y0, z0, x, y, z, hull, clearance = 0) {
  return boxSweep(boxes, x0, y0, z0, x, y, z, hull, false, clearance, !clearance);
}

// flight/game.ts
var STEP = 0.002;
var LAUNCH_BACK = 15;
var REST = 0.06;
var REWIND = 1;
var KEEP = 0.05;
var AIR_CLEAR = 0.5;
var CEILING = 20;
var SAMPLE = 10;
var LEAD = 5;
var UNIT = 0.0001;
var LONGEST = 600;
var ARMED_THR = 0.05;
var NEAR = 1;
var AXES = { x: 0, y: 1, z: 2 };
var ACROSS = { x: [2, 1], y: [0, 2], z: [0, 1] };
var turn = ([x, y, z, w], a, b, c) => {
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
};
var level = (q) => {
  const [x, , z] = turn(q, 0, 0, -1), yaw = Math.hypot(x, z) > 0.01 ? Math.atan2(-x, -z) : 0;
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
};
function through(g, a, b) {
  const centre = [g.x, g.y, g.z], k = AXES[g.axis], from = a[k] - centre[k], to = b[k] - centre[k];
  if (from < 0 === to < 0)
    return null;
  const t = from / (from - to), [u, v] = ACROSS[g.axis], off = (i) => Math.abs(a[i] + (b[i] - a[i]) * t - centre[i]);
  return off(u) <= (g.width ?? g.size) / 2 && off(v) <= (g.height ?? g.size) / 2 ? t : null;
}
function createGame(core, course, rates) {
  const boxes = [...course.beams, ...course.panels ?? []], scale = Math.min(1, Math.min(...course.cell ?? [course.cube]) / 4), start = startRing(course);
  const ahead = [Math.sin(start.h), -Math.cos(start.h)];
  const launch = [start.x - ahead[0] * LAUNCH_BACK * scale, REST, start.z - ahead[1] * LAUNCH_BACK * scale];
  const params = { rateProfile: rates, grav: 1, drag: 1, ceiling: course.bounds[4] + CEILING };
  const s = { pos: [...launch], vel: [0, 0, 0], q: [0, 0, 0, 1], omega: [0, 0, 0], thrust: 0 };
  let before = { pos: [...launch], q: [0, 0, 0, 1] }, owed = 0;
  let ticks = 0, startAt = null, endAt = null, armed = false, crashes = 0;
  let flown = [], splits = [], safe = [], lastTouch = { t: -1, cls: 0 };
  let path = [], startsAt = 0, jumps = [];
  core.airframe("air75");
  const size = core.hull;
  function put(pos, q) {
    s.pos = [...pos];
    s.q = [...q];
    s.vel = [0, 0, 0];
    s.omega = [0, 0, 0];
    s.thrust = 0;
    before = { pos: [...pos], q: [...q] };
  }
  function restart() {
    put(launch, [0, Math.sin(-start.h / 2), 0, Math.cos(-start.h / 2)]);
    owed = ticks = crashes = 0;
    startAt = endAt = null;
    armed = false;
    flown = course.targets.map(() => false);
    splits = [];
    safe = [];
    lastTouch = { t: -1, cls: 0 };
    path = [];
    jumps = [];
  }
  const clock = () => startAt === null ? 0 : ((endAt ?? ticks) - startAt) * STEP;
  const nearby = ([x, y, z]) => boxes.filter((b) => Math.abs(x - b[0]) < b[2] + NEAR && Math.abs(z - b[1]) < b[3] + NEAR && y > b[6] - NEAR && y < b[7] + NEAR);
  const record = (t, pos) => {
    if (t > path.at(-1).t)
      path.push({ t, pos: [...pos] });
  };
  const beyond = (a, b, steps) => b.map((v, i) => v + (v - a[i]) * steps);
  function recordStart(a, b) {
    path = [{ t: 0, pos: launch }, ...safe.map((p) => ({ t: Math.round(p.t / STEP), pos: p.pos })).filter((p) => p.t > 0 && p.t < ticks - 1 - LEAD)];
    startsAt = path.length;
    record(ticks - 1 - LEAD, beyond(b, a, LEAD));
    record(ticks + LEAD, beyond(a, b, LEAD));
  }
  function track() {
    if (endAt === null || path.at(-1).t - path[startsAt].t > LONGEST / STEP)
      return null;
    let was = [0, 0, 0, 0];
    return { start: startsAt, jumps: [...jumps], path: path.flatMap(({ t, pos }) => {
      const now = [t, ...pos.map((v) => Math.round(v / UNIT))], step2 = now.map((v, i) => v - was[i]);
      was = now;
      return step2;
    }) };
  }
  function remember(near) {
    const t = ticks * STEP, [x, y, z] = s.pos;
    while (safe.length > 1 && safe[1].t <= t - REWIND)
      safe.shift();
    if (t - (safe.at(-1)?.t ?? -1) < KEEP || y < AIR_CLEAR * scale || boxContact(near, x, y, z, x, y, z, discHull(size), PUSH_CLEAR))
      return;
    safe.push({ t, pos: [x, y, z], q: level(s.q) });
  }
  function crash(out) {
    out.push({ type: "crash" });
    const back = safe[0], running = startAt !== null && endAt === null;
    if (running)
      record(ticks, before.pos);
    if (startAt === null || !back) {
      put(launch, [0, Math.sin(-start.h / 2), 0, Math.cos(-start.h / 2)]);
      safe = [];
    } else {
      put(back.pos, back.q);
      safe = [{ ...back, t: ticks * STEP }];
    }
    if (running) {
      crashes++;
      startAt -= PENALTY / STEP;
      jumps.push(path.length);
      path.push({ t: Math.max(ticks, path.at(-1).t), pos: [...s.pos] });
    }
  }
  function bounce(hit, near, from, out) {
    const [nx, ny, nz, px, py, pz] = hit.push, v = s.vel, into = -(v[0] * nx + v[1] * ny + v[2] * nz);
    let cls = touchClass(into, 0);
    if (cls === CRASH && into < 0.75 * Math.hypot(...v))
      cls = KNOCK;
    if (cls === CRASH)
      return false;
    const hull = discHull(size, turn(s.q, 0, 1, 0)), clear = (p) => p[1] >= 0 && !boxContact(near, ...from, ...p, hull);
    const to = [[px, py, pz], from].find(clear);
    if (!to)
      return false;
    s.pos = [...to];
    core.knock(s, nx, ny, nz, into);
    const t = ticks * STEP;
    if (t - lastTouch.t >= TOUCH_QUIET || cls > lastTouch.cls)
      out.push({ type: cls === KNOCK ? "knock" : "touch" });
    lastTouch = { t, cls };
    return true;
  }
  function score(a, b, out) {
    if (startAt === null) {
      const side = (p) => (p[0] - start.x) * ahead[0] + (p[2] - start.z) * ahead[1], from = side(a), to = side(b);
      if (from < 0 && to >= 0) {
        const t = from / (from - to), at = a.map((v, i) => v + (b[i] - v) * t);
        if (Math.hypot(at[0] - start.x, at[1] - start.y, at[2] - start.z) <= start.r) {
          startAt = ticks - 1 + t;
          out.push({ type: "start" });
          recordStart(a, b);
        }
      }
      return;
    }
    if (endAt !== null)
      return;
    const passed = course.targets.map((g, i) => ({ i, t: flown[i] ? null : through(g, a, b) })).filter((p) => p.t !== null).sort((p, q) => p.t - q.t);
    for (const { i, t } of passed) {
      const time = (ticks - 1 + t - startAt) * STEP;
      flown[i] = true;
      splits.push(time);
      out.push({ type: "gate", i, n: splits.length, time });
      record(ticks - 1, a);
      if (splits.length === flown.length) {
        endAt = ticks - 1 + t;
        record(ticks + LEAD, beyond(a, b, LEAD));
        out.push({ type: "finish", time });
      } else
        record(ticks, b);
    }
    if (endAt === null && ticks - path.at(-1).t >= SAMPLE && ticks - path[startsAt].t <= LONGEST / STEP + SAMPLE)
      record(ticks, b);
  }
  function tick(sticks, out) {
    const from = [...s.pos], near = nearby(from);
    before = { pos: from, q: [...s.q] };
    remember(near);
    ticks++;
    let hit = null;
    const blocked = near.length ? (x, y, z) => !!(hit = boxContact(near, ...from, x, y, z, discHull(size, turn(s.q, 0, 1, 0)))) : undefined;
    if (core.step(s, sticks, params, () => 0, STEP, blocked) === "crash" && !(hit && !core.diverged && bounce(hit, near, from, out))) {
      crash(out);
      return;
    }
    if (![...s.pos, ...s.vel].every(Number.isFinite))
      throw new Error("the flight went out of range");
    score(from, s.pos, out);
  }
  function step(sticks, seconds) {
    const out = [];
    armed ||= sticks.thr < ARMED_THR;
    if (!armed)
      return out;
    for (owed += seconds / STEP;owed >= 1 - 0.000001; owed--)
      tick(sticks, out);
    owed = Math.max(0, owed);
    return out;
  }
  restart();
  return {
    step,
    restart,
    get pose() {
      const t = owed, mix = (a, b, sign = 1) => a.map((v, i) => v + (sign * b[i] - v) * t);
      const same = before.q.reduce((n, v, i) => n + v * s.q[i], 0) < 0 ? -1 : 1, q = mix(before.q, s.q, same), l = Math.hypot(...q);
      return { pos: mix(before.pos, s.pos), q: q.map((v) => v / l) };
    },
    get state() {
      return s;
    },
    get flown() {
      return flown;
    },
    get splits() {
      return splits;
    },
    get crashes() {
      return crashes;
    },
    get armed() {
      return armed;
    },
    get track() {
      return track();
    },
    get time() {
      return clock();
    },
    get started() {
      return startAt !== null;
    },
    get finished() {
      return endAt !== null;
    }
  };
}
// flight/rotor.ts
var BASELINE = Object.freeze({
  fsMax: 720,
  blades: 3,
  lag: 0.012,
  decay: 3.5,
  imb: -36,
  side: -35,
  elec: 4.5,
  bright: 1,
  whine: -46,
  cog: 62,
  bb: -14,
  bbCenter: 4,
  am: 0.5,
  loud: 2.2,
  motorVol: -9,
  jitter: 6,
  drift: 12,
  detune: 1,
  alphaFull: 530,
  yawFull: 250,
  yawHold: 0.025,
  idle: 0.05,
  width: 0.3,
  washDepth: 55,
  washDiff: 0.18,
  vol: -6
});
var SETTINGS = Object.freeze({ volume: 0.5, size: 0, character: 0.5, split: 0.5 });
var RANGES = Object.freeze({
  fsMax: [150, 1500],
  blades: [2, 5],
  lag: [0.005, 0.06],
  decay: [1, 12],
  imb: [-50, -6],
  side: [-50, -10],
  elec: [0, 9],
  bright: [0.3, 2],
  whine: [-70, -10],
  cog: [12, 96],
  bb: [-50, 0],
  bbCenter: [1, 10],
  am: [0, 1],
  loud: [1, 4],
  motorVol: [-30, 6],
  jitter: [0, 60],
  drift: [0, 60],
  detune: [0, 3],
  alphaFull: [100, 2000],
  yawFull: [50, 1000],
  yawHold: [0, 0.08],
  idle: [0, 0.2],
  width: [0, 1],
  washDepth: [0, 200],
  washDiff: [0, 0.5],
  vol: [-40, 6]
});
var SIZE = Object.freeze({
  fsMax: [720, 420],
  lag: [0.012, 0.03],
  decay: [3.5, 6],
  cog: [62, 84],
  bbCenter: [4, 5],
  elec: [4.5, 1.5]
});
var CHARACTER = Object.freeze({
  imb: [-48, -36, -24],
  side: [-46, -35, -24],
  detune: [0.3, 1, 2.2],
  drift: [4, 12, 28],
  jitter: [2, 6, 18],
  whine: [-60, -46, -34],
  bb: [-20, -14, -8]
});
var SPLIT = Object.freeze({
  alphaFull: [1060, 530, 265],
  yawFull: [500, 250, 125],
  washDepth: [25, 55, 110],
  washDiff: [0.08, 0.18, 0.34],
  width: [0.12, 0.3, 0.55]
});
var SCALED = new Set(["fsMax", "lag", "cog", "bbCenter", "alphaFull", "yawFull"]);
var WAVE_KEYS = ["blades", "decay", "imb", "side", "elec"];
var dB = (x) => Math.pow(10, x / 20);
var unit = (v, fallback) => typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
var lerp = (a, b, t) => a + (b - a) * t;
var across = (r, t) => t < 0.5 ? lerp(r[0], r[1], t * 2) : lerp(r[1], r[2], (t - 0.5) * 2);
function paramsFor(s, base = null) {
  const size = unit(s.size, base ? base.size : SETTINGS.size), character = unit(s.character, SETTINGS.character);
  const split = unit(s.split, SETTINGS.split);
  if (!base) {
    const p2 = { ...BASELINE };
    for (const [k, r] of Object.entries(SIZE))
      p2[k] = lerp(r[0], r[1], size);
    for (const [k, r] of Object.entries(CHARACTER))
      p2[k] = across(r, character);
    for (const [k, r] of Object.entries(SPLIT))
      p2[k] = across(r, split);
    return p2;
  }
  const p = { ...base.params };
  const move = (key, from, to) => {
    const k = key, [lo, hi] = RANGES[k];
    p[k] = Math.max(lo, Math.min(hi, SCALED.has(k) ? p[k] * (to / from) : p[k] + (to - from)));
  };
  for (const [k, r] of Object.entries(SIZE))
    move(k, lerp(r[0], r[1], base.size), lerp(r[0], r[1], size));
  for (const [k, r] of Object.entries(CHARACTER))
    move(k, r[1], across(r, character));
  for (const [k, r] of Object.entries(SPLIT))
    move(k, r[1], across(r, split));
  return p;
}
function volumeGain(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v / SETTINGS.volume : 0;
}
var LAYOUT = Object.freeze([
  { name: "RR", x: 1, y: -1, d: 1 },
  { name: "FR", x: 1, y: 1, d: -1 },
  { name: "RL", x: -1, y: -1, d: -1 },
  { name: "FL", x: -1, y: 1, d: 1 }
]);
function mixMotors(p, thrust, alpha, yawRate, wash, washN) {
  const cl = (x) => Math.max(-0.5, Math.min(0.5, x));
  const wd = p.washDiff * wash * 3;
  const dR = cl(0.5 * alpha[0] / p.alphaFull + wd * washN[0]), dP = cl(0.5 * alpha[1] / p.alphaFull + wd * washN[1]);
  const dY = cl(0.5 * alpha[2] / p.yawFull + p.yawHold * yawRate + wd * 0.5 * washN[2]);
  const m = LAYOUT.map((M) => thrust + dR * -M.x + dP * -M.y + dY * M.d);
  const hi = Math.max(...m);
  if (hi > 1)
    for (let i = 0;i < 4; i++)
      m[i] -= hi - 1;
  const lo = Math.min(...m);
  if (lo < p.idle)
    for (let i = 0;i < 4; i++)
      m[i] += p.idle - lo;
  return m.map((v) => Math.max(0, Math.min(1, v)));
}
function washFrom(upSpeed, thrust) {
  const fall = unit((-upSpeed - 1) / 2, 0), push = unit((thrust - 0.08) / 0.12, 0);
  return fall * push;
}
var ACCEL_SMOOTH = 0.01;
function createAccelEstimator() {
  const prev = [0, 0, 0], a = [0, 0, 0];
  let primed = false;
  return {
    update(rates, dt) {
      if (!(dt > 0 && dt <= 0.1) || !primed) {
        for (let i = 0;i < 3; i++) {
          prev[i] = rates[i];
          a[i] = 0;
        }
        primed = true;
        return a;
      }
      const k = 1 - Math.exp(-dt / ACCEL_SMOOTH);
      for (let i = 0;i < 3; i++) {
        a[i] += ((rates[i] - prev[i]) / dt - a[i]) * k;
        prev[i] = rates[i];
      }
      return a;
    },
    reset() {
      primed = false;
      a.fill(0);
    }
  };
}
function createRotorVoice(ac, out, initial, rand = Math.random) {
  let p = { ...initial }, gain = 1, live = false;
  const washN = [0, 0, 0];
  const motors = LAYOUT.map((M) => ({
    ...M,
    cmd: 0,
    rpm: 0,
    imbOff: (rand() * 2 - 1) * 4,
    det: rand() * 2 - 1,
    phases: Array.from({ length: 49 }, () => rand() * Math.PI * 2)
  }));
  function smoothNoise(sec, pts) {
    const sr = ac.sampleRate, n = Math.floor(sr * sec), b = ac.createBuffer(1, n, sr), d = b.getChannelData(0);
    const k = Math.max(2, Math.round(sec * pts)), v = [];
    for (let i = 0;i < k; i++)
      v.push(rand() * 2 - 1);
    v.push(v[0]);
    let ss = 0;
    for (let i = 0;i < n; i++) {
      const q = i / n * k, j = Math.floor(q), u = (1 - Math.cos((q - j) * Math.PI)) / 2, y = v[j] * (1 - u) + v[j + 1] * u;
      d[i] = y;
      ss += y * y;
    }
    const r = Math.sqrt(ss / n) || 1;
    for (let i = 0;i < n; i++)
      d[i] /= r;
    return b;
  }
  function whiteNoise(sec) {
    const sr = ac.sampleRate, b = ac.createBuffer(1, Math.floor(sr * sec), sr), d = b.getChannelData(0);
    for (let i = 0;i < d.length; i++)
      d[i] = rand() * 2 - 1;
    return b;
  }
  const sources = [];
  function loop(buf, rate) {
    const s = ac.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, rand() * buf.duration);
    sources.push(s);
    return s;
  }
  function motorWave(m) {
    const N = 48, B = p.blades, re = new Float32Array(N + 1), im = new Float32Array(N + 1);
    for (let h = 1;h <= N; h++) {
      let L;
      if (h % B === 0) {
        const k = h / B;
        L = -p.decay * (k - 1);
        if (k === 2)
          L += p.elec;
      } else if (h < B)
        L = p.imb + m.imbOff - (h - 1) * 6;
      else
        L = p.side + m.imbOff * 0.5 - p.decay * Math.floor(h / B) * 0.7;
      const a = dB(L);
      re[h] = a * Math.cos(m.phases[h]);
      im[h] = a * Math.sin(m.phases[h]);
    }
    return ac.createPeriodicWave(re, im, { disableNormalization: true });
  }
  const master = ac.createGain();
  master.gain.value = 0;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.ratio.value = 4;
  master.connect(comp);
  comp.connect(out);
  const fastB = smoothNoise(8, 40), slowB = smoothNoise(16, 2), white = whiteNoise(2);
  const nodes = motors.map((m) => {
    const osc = ac.createOscillator();
    osc.setPeriodicWave(motorWave(m));
    osc.frequency.value = 300;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 0.5;
    lp.frequency.value = 4000;
    const g = ac.createGain();
    g.gain.value = 0;
    const pan = ac.createStereoPanner();
    pan.pan.value = m.x * p.width;
    const wh = ac.createOscillator();
    wh.type = "triangle";
    wh.frequency.value = 6000;
    const whg = ac.createGain();
    whg.gain.value = 0;
    osc.connect(lp);
    lp.connect(g);
    g.connect(pan);
    pan.connect(master);
    wh.connect(whg);
    whg.connect(pan);
    const fast = loop(fastB, 0.9 + 0.2 * rand()), slow = loop(slowB, 0.8 + 0.4 * rand());
    const fg = ac.createGain(), sg = ac.createGain(), ag = ac.createGain();
    ag.gain.value = 0;
    fast.connect(fg);
    slow.connect(sg);
    fg.connect(osc.detune);
    sg.connect(osc.detune);
    fg.connect(wh.detune);
    sg.connect(wh.detune);
    fast.connect(ag);
    ag.connect(g.gain);
    osc.start();
    wh.start();
    sources.push(osc, wh);
    return { osc, lp, g, pan, wh, whg, fg, sg, ag };
  });
  const nz = loop(white, 1), bp = ac.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 0.8;
  const amG = ac.createGain(), amOsc = ac.createOscillator(), amD = ac.createGain(), bbG = ac.createGain();
  bbG.gain.value = 0;
  amOsc.frequency.value = 900;
  amOsc.connect(amD);
  amD.connect(amG.gain);
  amOsc.start();
  sources.push(amOsc);
  nz.connect(bp);
  bp.connect(amG);
  amG.connect(bbG);
  bbG.connect(master);
  function setParams(next) {
    const rebuild = WAVE_KEYS.some((k) => next[k] !== p[k]);
    p = { ...next };
    if (rebuild)
      motors.forEach((m, i) => nodes[i].osc.setPeriodicWave(motorWave(m)));
  }
  function setVolume(v) {
    gain = volumeGain(v);
  }
  function update(f, dt) {
    const t = ac.currentTime, on = f.on && gain > 0;
    if (!on) {
      if (live) {
        master.gain.setTargetAtTime(0, t, 0.05);
        live = false;
      }
      return;
    }
    live = true;
    const step = dt > 0 ? Math.min(dt, 0.1) : 0;
    for (let n = Math.ceil(step / 0.002), s = 0;s < n; s++) {
      const k = Math.min(1, step / n * 25);
      for (let i = 0;i < 3; i++)
        washN[i] += (rand() * 2 - 1 - washN[i]) * k;
    }
    const cmd = mixMotors(p, f.thrust, f.alpha, f.yawRate, f.wash, washN);
    let sum = 0;
    motors.forEach((M, i) => {
      const v = nodes[i], rpmT = Math.sqrt(cmd[i]), fs = p.fsMax * rpmT * (1 + M.det * p.detune / 100), bpf = p.blades * fs;
      M.cmd = cmd[i];
      M.rpm += (rpmT - M.rpm) * (1 - Math.exp(-step / p.lag));
      sum += rpmT;
      v.osc.frequency.setTargetAtTime(fs, t, p.lag);
      v.lp.frequency.setTargetAtTime(Math.min(18000, bpf * (2 + 6 * rpmT) * p.bright), t, p.lag);
      const amp = dB(p.motorVol) * 0.25 * Math.pow(rpmT, p.loud);
      v.g.gain.setTargetAtTime(amp, t, p.lag);
      v.ag.gain.setTargetAtTime(amp * 0.35 * f.wash, t, 0.03);
      const wf = p.cog * fs;
      v.wh.frequency.setTargetAtTime(Math.min(wf, 20000), t, p.lag);
      v.whg.gain.setTargetAtTime(wf > 17000 ? 0 : dB(p.whine) * Math.pow(1 - rpmT, 2), t, p.lag);
      v.fg.gain.setTargetAtTime(p.jitter + f.wash * p.washDepth, t, 0.03);
      v.sg.gain.setTargetAtTime(p.drift, t, 0.1);
      v.pan.pan.setTargetAtTime(M.x * p.width, t, 0.05);
    });
    const mr = sum / 4, mbpf = p.blades * p.fsMax * mr;
    bp.frequency.setTargetAtTime(Math.min(16000, mbpf * p.bbCenter), t, 0.03);
    amOsc.frequency.setTargetAtTime(mbpf, t, 0.03);
    amG.gain.setTargetAtTime(1 - p.am, t, 0.05);
    amD.gain.setTargetAtTime(p.am, t, 0.05);
    bbG.gain.setTargetAtTime(dB(p.bb) * Math.pow(mr, 2.5) * (1 + 1.5 * f.wash), t, 0.03);
    master.gain.setTargetAtTime(dB(p.vol) * gain, t, 0.05);
  }
  function stop() {
    for (const s of sources)
      s.stop();
    comp.disconnect();
  }
  return { motors, params: () => ({ ...p }), setParams, setVolume, update, stop };
}

// flight/index.ts
async function loadCore(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, { env: { emscripten_notify_memory_growth: () => {} } }), e = instance.exports;
  e._initialize?.();
  return createBfCore(e);
}
export {
  washFrom,
  rateBounds,
  rateAt,
  paramsFor,
  normalRates,
  loadCore,
  createRotorVoice,
  createGame,
  createAccelEstimator,
  STEP,
  RATE_AXES,
  AIR75_RATES
};
