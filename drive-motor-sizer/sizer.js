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
// The same as for the wheels, but these start in cm
UNITS.mass_height = { cm: 0.01, mm: 0.001, m: 1, in: 0.0254, ft: 0.3048 };
UNITS.wheelbase = UNITS.mass_height;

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
 * (%), `rolling` and `grip` (coefficients), `driven_weight` (%), the part of
 * the weight that's on the drive wheels, and optionally `mass_height` (m), how
 * high its center of mass is, and `wheelbase` (m), between its axles
 * @returns what each motor needs: `speed` (rad/s), `torque` (N·m) if all share
 * the work evenly, `rear_torque` (N·m) for the rear ones if they share it like
 * the weight, `needed_torque` (N·m), the highest of these that's known, and
 * `power` (W) with that torque. The grip: `push` (N), how hard the drive wheels
 * push against the ground, `max_push` (N), how hard they can before they slip,
 * `grip_used` (%), and `grip_incline` (degrees), the steepest incline where
 * they don't slip. The weight shift: `rear_weight` (%), the part on the rear
 * wheels, and `tip_incline` (degrees), where it tips over backward. A result is
 * `NaN` if an input that it depends on is.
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

  // Climbing and speeding up shift weight to the rear wheels. The center of
  // mass is halfway between the axles.
  const rear_share =
    0.5 +
    (inputs.mass_height / inputs.wheelbase) *
      (Math.tan(incline) +
        inputs.acceleration / (GRAVITY * Math.cos(incline)));
  // The incline where the front wheels carry nothing
  const balance = inputs.wheelbase / (2 * inputs.mass_height);
  const tip_incline =
    Math.atan(balance) -
    Math.asin(inputs.acceleration / (GRAVITY * Math.hypot(1, balance)));
  // With casters or an odd number of motors, this can't tell which motors are
  // at the rear
  const same_motors = inputs.motors % 2 === 0 && inputs.driven_weight === 100;
  const rear_torque = same_motors
    ? torque * 2 * Math.min(1, rear_share)
    : NaN;
  const needed_torque = Number.isFinite(rear_torque) ? rear_torque : torque;
  const power = needed_torque * speed;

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
    rear_torque,
    needed_torque,
    power,
    push,
    max_push,
    grip_used: (100 * push) / max_push,
    grip_incline: (grip_incline * 180) / Math.PI,
    rear_weight: 100 * Math.min(1, rear_share),
    tip_incline: (tip_incline * 180) / Math.PI,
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
 * @param {number} max - the steepest incline to try (degrees)
 * @returns {number} the steepest incline (degrees), up to `max`, that this
 * torque is enough for. -1 if it isn't enough on flat ground.
 */
function findMotorIncline(inputs, torque, max) {
  const isEnough = (incline) =>
    sizeMotors({ ...inputs, incline }).needed_torque <= torque;
  if (max < 0 || !isEnough(0)) {
    return -1;
  }
  if (isEnough(max)) {
    return max;
  }
  // Halve the range until it's much smaller than what the page shows
  let low = 0;
  let high = max;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (isEnough(middle)) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return low;
}
