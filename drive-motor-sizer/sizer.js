// Copyright 2026 Khalil Estell and the libhal contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// How much of the formulas' unit is in each of the units to pick from. The
// first one is picked at the start.
const UNITS = {
  mass: { kg: 1, g: 0.001, lb: 0.45359237 },
  wheel_diameter: { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 },
  velocity: {
    "m/s": 1,
    "km/h": 1 / 3.6,
    "ft/s": 0.3048,
    mph: 0.44704,
  },
  acceleration: { "m/s²": 1, "ft/s²": 0.3048 },
  torque: {
    "N·m": 1,
    "kgf·cm": 0.0980665,
    "ozf·in": 0.00706155181,
    "lbf·in": 0.112984829,
  },
  speed: { rpm: (2 * Math.PI) / 60, "rad/s": 1 },
  power: { W: 1, hp: 745.699872 },
};
UNITS.stall_torque = UNITS.torque;
UNITS.no_load_speed = UNITS.speed;
UNITS.climb_speed = UNITS.velocity;

// Cautious picks from published values, mostly for car tires. The page's help
// lists them with their sources, so change both.
const SURFACES = {
  "Hard floor": { rolling: 0.015, grip: 0.6 },
  "Wet concrete": { rolling: 0.018, grip: 0.45 },
  "Packed gravel": { rolling: 0.02, grip: 0.55 },
  "Dry dirt": { rolling: 0.05, grip: 0.65 },
  Grass: { rolling: 0.1, grip: 0.35 },
  "Loose sand": { rolling: 0.3, grip: 0.5 },
};

const GRAVITY = 9.81;

/**
 * Size the motors for the hardest moment: speeding up while climbing the
 * steepest incline. This starts from the formulas of RobotShop's Drive Motor
 * Sizing Tool, and adds rolling resistance and grip.
 *
 * @param inputs - the robot: `mass` (kg), `motors`, `wheel_diameter` (m),
 * `velocity` (m/s), `incline` (degrees), `acceleration` (m/s²), `efficiency`
 * (%), `rolling` and `grip` (coefficients), and `driven_weight` (%), the part
 * of the weight that's on the drive wheels
 * @returns what each motor needs: `speed` (rad/s), `torque` (N·m) and `power`
 * (W); and the grip: `push` (N), how hard the drive wheels push against the
 * ground, `max_push` (N), how hard they can before they slip, `grip_used` (%),
 * and `grip_incline` (degrees), the steepest incline where they don't slip. A
 * result is `NaN` if an input that it depends on is.
 */
function sizeMotors(inputs) {
  const incline = (inputs.incline * Math.PI) / 180;
  const radius = inputs.wheel_diameter / 2;
  const speed = inputs.velocity / radius;
  const force =
    inputs.mass *
    (inputs.acceleration +
      GRAVITY * Math.sin(incline) +
      GRAVITY * inputs.rolling * Math.cos(incline));
  const torque =
    ((force * radius) / inputs.motors) * (100 / inputs.efficiency);
  const power = torque * speed;

  // A drive wheel's own rolling resistance takes torque, but no grip. The
  // other wheels have to be pushed along.
  const driven = inputs.driven_weight / 100;
  const other_rolling = inputs.rolling * (1 - driven);
  const push =
    inputs.mass *
    (inputs.acceleration +
      GRAVITY * Math.sin(incline) +
      GRAVITY * other_rolling * Math.cos(incline));
  const max_push =
    inputs.mass * GRAVITY * Math.cos(incline) * driven * inputs.grip;
  // The incline where both are the same
  const slope = driven * inputs.grip - other_rolling;
  const grip_incline =
    Math.atan(slope) -
    Math.asin(inputs.acceleration / (GRAVITY * Math.hypot(1, slope)));

  return {
    speed,
    torque,
    power,
    push,
    max_push,
    grip_used: (100 * push) / max_push,
    grip_incline: (grip_incline * 180) / Math.PI,
  };
}

/**
 * What a motor does at a voltage. Its speed falls in a straight line from no
 * load to stall, and both ends scale with the voltage.
 *
 * @param rating - the motor's `no_load_speed` (rad/s) and `stall_torque` (N·m)
 * at its rated voltage
 * @param {number} voltage_ratio - its voltage divided by its rated voltage
 * @param {number} speed - how fast it has to turn (rad/s)
 * @returns its `no_load_speed` (rad/s) and `stall_torque` (N·m) at that
 * voltage, and `torque` (N·m), the most it gives at that speed. That's negative
 * if it can't turn that fast.
 */
function runMotor(rating, voltage_ratio, speed) {
  const no_load_speed = rating.no_load_speed * voltage_ratio;
  const stall_torque = rating.stall_torque * voltage_ratio;
  const torque = stall_torque * (1 - speed / no_load_speed);
  return { no_load_speed, stall_torque, torque };
}

/**
 * @param rating - the motor, as for `runMotor()`
 * @returns {number} the lowest voltage, divided by its rated voltage, at which
 * the motor gives the torque (N·m) at the speed (rad/s)
 */
function findVoltageRatio(rating, speed, torque) {
  return torque / rating.stall_torque + speed / rating.no_load_speed;
}

/**
 * @param inputs - the robot, as for `sizeMotors()`
 * @param {number} torque - what each motor gives (N·m)
 * @returns {number} the steepest incline (degrees) that this torque is enough
 * for, if the wheels don't slip. Negative if it isn't enough on flat ground.
 */
function findMotorIncline(inputs, torque) {
  const radius = inputs.wheel_diameter / 2;
  const force = (torque * inputs.motors * (inputs.efficiency / 100)) / radius;
  // This solves slope = sin(incline) + rolling * cos(incline)
  const slope = (force / inputs.mass - inputs.acceleration) / GRAVITY;
  const sine = slope / Math.hypot(1, inputs.rolling);
  const incline =
    Math.asin(Math.max(-1, Math.min(1, sine))) - Math.atan(inputs.rolling);
  return (incline * 180) / Math.PI;
}
