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

const $ = (selector) => document.querySelector(selector);

// Its fields, and the units of the results, are what a link or file holds
const form = $("#robot");

// The numbers that each input can be
const LIMITS = {
  mass: { above: 0 },
  motors: { min: 1, whole: true },
  wheel_diameter: { above: 0 },
  velocity: { min: 0 },
  incline: { min: 0, max: 90 },
  acceleration: { min: 0 },
  efficiency: { above: 0, max: 100 },
  rolling: { min: 0 },
  grip: { above: 0 },
  driven_weight: { above: 0, max: 100 },
  mass_height: { above: 0, optional: true },
  wheelbase: { above: 0, optional: true },
  no_load_speed: { above: 0, optional: true },
  stall_torque: { above: 0, optional: true },
  rated_voltage: { above: 0, optional: true },
  voltage: { above: 0, optional: true },
  climb_speed: { above: 0, optional: true },
};

// How much of its stall torque a brushed motor can give for long, according to
// https://www.pololu.com/product/994/faqs
const MAX_STALL_PERCENT = 25;

function showNotice(text) {
  $("#notice .toast-body").textContent = text;
  bootstrap.Toast.getOrCreateInstance("#notice").show();
}

/* Inputs and results */

/**
 * @returns {string} what's wrong with an input, or an empty string
 */
function findError(name) {
  const limits = LIMITS[name];
  const value = form.elements[name].valueAsNumber;
  if (Number.isNaN(value)) {
    // Text that isn't a number also has an empty value
    if (limits.optional && !form.elements[name].validity.badInput) {
      return "";
    }
    return "Enter a number";
  }
  if (limits.whole && !Number.isInteger(value)) {
    return "Enter a whole number";
  }
  if (value <= limits.above) {
    return `Must be more than ${limits.above}`;
  }
  if (value < limits.min) {
    return `Must be at least ${limits.min}`;
  }
  if (value > limits.max) {
    return `Must be at most ${limits.max}`;
  }
  return "";
}

function showError(name) {
  const error = findError(name);
  form.elements[name].classList.toggle("is-invalid", error !== "");
  $(`#${name}-error`).textContent = error;
}

/**
 * @returns {number} how much of the formulas' unit is in the picked unit
 */
function unitOf(name) {
  return UNITS[name][form.elements[`${name}_unit`].value];
}

function toText(value) {
  return Number.isFinite(value) ? String(Number(value.toPrecision(4))) : "–";
}

/**
 * Warn if the wheels would slip, which no motor can fix
 */
function showGrip(inputs, results) {
  const limit = results.grip_incline;
  let text = "";
  if (results.grip_used > 100 && limit < 0) {
    text =
      "The wheels would slip, even on flat ground. Speed up more gently, or " +
      "put more weight on the drive wheels.";
  } else if (results.grip_used > 100) {
    text =
      `The wheels would slip on a ${toText(inputs.incline)}° incline. With ` +
      `this grip and acceleration, they can climb up to ${toText(limit)}°. ` +
      "Stronger motors don't help.";
  }
  $("#slip").textContent = text;
  $("#slip").hidden = text === "";
}

/**
 * Show what the weight shift does, if the center of mass and wheelbase are
 * filled in
 */
function showWeightShift(inputs, results) {
  const limit = results.tip_incline;
  const is_known = Number.isFinite(limit);
  for (const id of ["#rear-torque-row", "#tip-row", "#shift-math"]) {
    $(id).hidden = !is_known;
  }
  $("#rear-torque").textContent = toText(
    results.rear_torque / unitOf("torque")
  );
  $("#rear-torque-unit").textContent = form.elements.torque_unit.value;
  // Below 0, it tips over on flat ground too
  $("#tip-incline").textContent = limit < 0 ? "–" : toText(limit);

  let text = "";
  if (limit < 0) {
    text =
      "The robot would tip over backward, even on flat ground. Speed up more " +
      "gently, lower its center of mass, or make it longer.";
  } else if (inputs.incline > limit) {
    text =
      `The robot would tip over backward on a ${toText(inputs.incline)}° ` +
      `incline. With this acceleration, it can climb up to ` +
      `${toText(limit)}°.`;
  }
  $("#tip").textContent = text;
  $("#tip").hidden = text === "";

  $("#shift-note").hidden =
    !is_known ||
    !Number.isFinite(results.torque) ||
    Number.isFinite(results.rear_torque);
}

/**
 * @param inputs - the robot and the motor
 * @param {number} voltage_ratio - the battery's voltage divided by the motor's
 * rated voltage
 * @returns {string} how steep the robot can climb with the motor at the
 * climbing speed, and how fast on the steepest incline
 */
function describeClimb(inputs, results, voltage_ratio) {
  const radius = inputs.wheel_diameter / 2;
  const speed = inputs.climb_speed || inputs.velocity;
  const motor = runMotor(inputs, voltage_ratio, speed / radius);
  // The tipping incline isn't always known
  const tips = results.tip_incline < results.grip_incline;
  const ground_limit = tips ? results.tip_incline : results.grip_incline;
  if (!Number.isFinite(motor.torque + results.needed_torque + ground_limit)) {
    return "";
  }
  const limit = findMotorIncline(inputs, motor.torque, ground_limit);

  const speedText = (value) =>
    `${toText(value / unitOf("climb_speed"))} ` +
    form.elements.climb_speed_unit.value;

  let text;
  if (motor.torque <= 0) {
    text = `The motor can't reach ${speedText(speed)}, even with no load.`;
  } else if (limit < 0) {
    text = `At ${speedText(speed)}, the robot can't speed up on flat ground.`;
  } else {
    let reason = tips ? "the robot tips over" : "the wheels slip";
    if (limit < ground_limit) {
      reason = "the motor isn't strong enough";
    }
    text =
      `At ${speedText(speed)}, the robot can climb up to ${toText(limit)}°. ` +
      `Above that, ${reason}.`;
    const needed = sizeMotors({ ...inputs, incline: limit }).needed_torque;
    const percent = (100 * needed) / inputs.stall_torque;
    if (percent > MAX_STALL_PERCENT) {
      text +=
        ` That takes ${toText(percent)}% of the motor's rated stall torque, ` +
        "so only do it for a short time.";
    }
  }

  text += ` On your steepest incline, ${toText(inputs.incline)}°, `;
  if (results.grip_used > 100) {
    return `${text}the wheels slip at any speed.`;
  }
  if (inputs.incline > results.tip_incline) {
    return `${text}the robot tips over at any speed.`;
  }
  if (results.needed_torque >= motor.stall_torque) {
    return `${text}the motor isn't strong enough at any speed.`;
  }
  const share = 1 - results.needed_torque / motor.stall_torque;
  const top_speed = motor.no_load_speed * share * radius;
  return `${text}it can go up to ${speedText(top_speed)}.`;
}

/**
 * Compare the motor, if it's filled in, with what the robot needs
 */
function showMotor(inputs, results) {
  // Either voltage is the same as the other if it isn't filled in
  const rated_voltage = inputs.rated_voltage || inputs.voltage;
  const voltage = inputs.voltage || inputs.rated_voltage;
  const voltage_ratio = voltage / rated_voltage || 1;

  $("#overvoltage").hidden = voltage_ratio <= 2;
  $("#overvoltage").textContent =
    `Your ${toText(voltage)} V battery is ${toText(voltage_ratio)} times the ` +
    `motor's ${toText(rated_voltage)} V. More than twice may be too far above ` +
    "its rating: the motor can overheat or wear out quickly.";

  const motor = runMotor(inputs, voltage_ratio, results.speed);
  const climb = describeClimb(inputs, results, voltage_ratio);
  $("#climb").textContent = climb;
  $("#climb").hidden = climb === "";

  const curve = $("#torque-curve");
  curve.hidden = !Number.isFinite(motor.stall_torque * motor.no_load_speed);
  if (!curve.hidden) {
    curve.href = makeCurveLink(motor);
  }

  const verdict = $("#verdict");
  if (!Number.isFinite(motor.torque) || !Number.isFinite(results.needed_torque)) {
    verdict.className = "note";
    verdict.textContent =
      "Fill in a motor's no-load speed and stall torque to see whether it can " +
      "move this robot.";
    return;
  }

  const torqueText = (value) =>
    `${toText(value / unitOf("torque"))} ${form.elements.torque_unit.value}`;
  const speedText = (value) =>
    `${toText(value / unitOf("speed"))} ${form.elements.speed_unit.value}`;
  const who = Number.isFinite(results.rear_torque)
    ? "a rear motor"
    : "the robot";
  const gives =
    `At ${speedText(results.speed)} it gives up to ` +
    `${torqueText(motor.torque)}, and ${who} needs ` +
    `${torqueText(results.needed_torque)}.`;

  // Heat comes from the current, which depends on the torque and not on the
  // voltage. So this compares with the stall torque at the rated voltage.
  const stall_percent = (100 * results.needed_torque) / inputs.stall_torque;
  const gets_hot = stall_percent > MAX_STALL_PERCENT;
  const works = motor.torque >= results.needed_torque && motor.torque > 0;

  let text;
  if (motor.torque <= 0) {
    text =
      `Too slow. It turns at ${speedText(motor.no_load_speed)} with no load, ` +
      `and the robot needs ${speedText(results.speed)}.`;
  } else if (!works) {
    text = `Not strong enough. ${gives}`;
  } else {
    const spare = 100 * (1 - results.needed_torque / motor.torque);
    const start = gets_hot
      ? "Strong enough for a short time."
      : "This motor can do it.";
    text = `${start} ${gives} That leaves ${toText(spare)}% to spare.`;
  }

  if (voltage_ratio !== 1) {
    text +=
      ` With ${toText(voltage)} V instead of its rated ` +
      `${toText(rated_voltage)} V, its speed and torque are ` +
      `${toText(100 * voltage_ratio)}% of its ratings.`;
  }

  const needed_ratio = findVoltageRatio(inputs, results.speed, results.needed_torque);
  const needed_voltage = Number.isFinite(rated_voltage)
    ? `${toText(needed_ratio * rated_voltage)} V`
    : `${toText(needed_ratio)} times its rated voltage`;
  if (works) {
    text += ` It needs at least ${needed_voltage} for this.`;
  } else if (needed_ratio <= 2) {
    text += ` It would work with at least ${needed_voltage}.`;
  } else {
    text +=
      ` It would take ${needed_voltage}, which is more than twice its rating, ` +
      "so look for another motor or gearbox.";
  }

  if (gets_hot) {
    text +=
      ` The needed torque is ${toText(stall_percent)}% of its rated stall ` +
      "torque. " +
      `Brushed motors often overheat above about ${MAX_STALL_PERCENT}% if ` +
      "they run like that for long, at any voltage.";
  }

  const works_color = gets_hot ? "alert-warning" : "alert-success";
  verdict.className = `alert ${works ? works_color : "alert-danger"}`;
  verdict.textContent = text;
}

/**
 * @returns {string} a link to the Motor Torque Curve page with this motor
 */
function makeCurveLink(motor) {
  const rpm = (motor.no_load_speed / UNITS.speed.rpm).toPrecision(6);
  const fields = new URLSearchParams({
    motor_name: "Motor",
    motor_url: "",
    no_load_speed: Number(rpm),
    // Any point of the line will do. This is the middle.
    rated_speed: Number(rpm) / 2,
    rated_torque: Number((motor.stall_torque / 2).toPrecision(6)),
    // Not known. 0 makes it a flat line.
    no_load_current: 0,
    rated_current: 0,
    current_limit: 0,
  });
  const data = encodeURIComponent(btoa(fields.toString()));
  return `../motor-torque/?data=${data}`;
}

function showResults() {
  const inputs = {};
  for (const name of Object.keys(LIMITS)) {
    const unit = UNITS[name] ? unitOf(name) : 1;
    const value = form.elements[name].valueAsNumber * unit;
    inputs[name] = findError(name) === "" ? value : NaN;
  }
  const results = sizeMotors(inputs);

  // The formulas, in their own units
  const values = { ...inputs, ...results };
  for (const element of document.querySelectorAll("[data-value]")) {
    element.textContent = toText(values[element.dataset.value]);
  }

  $("#torque").textContent = toText(results.torque / unitOf("torque"));
  $("#speed").textContent = toText(results.speed / unitOf("speed"));
  $("#power").textContent = toText(results.power / unitOf("power"));
  $("#grip-used").textContent = toText(results.grip_used);
  // Below 0, they slip on flat ground too
  $("#grip-incline").textContent =
    results.grip_incline < 0 ? "–" : toText(results.grip_incline);
  showGrip(inputs, results);
  showWeightShift(inputs, results);
  showMotor(inputs, results);

  const name = form.elements.name.value.trim();
  document.title = name ? `${name} – Drive Motor Sizer` : "Drive Motor Sizer";
}

/* Links and files */

/**
 * @returns {string} everything that was filled in, as JSON
 */
function toJson(indent) {
  const fields = Object.fromEntries(new FormData(form));
  return JSON.stringify({ tool: "drive-motor-sizer", ...fields }, null, indent);
}

/**
 * Fill in the page from the JSON of a link or file. Nothing changes if it
 * throws.
 *
 * @throws {Error} if the JSON isn't from this page
 */
function restore(json) {
  // Fields that older links and files don't have
  const later_fields = {
    climb_speed: "",
    climb_speed_unit: "m/s",
    mass_height: "",
    mass_height_unit: "cm",
    wheelbase: "",
    wheelbase_unit: "cm",
  };
  const saved = { ...later_fields, ...JSON.parse(json) };
  if (saved.tool !== "drive-motor-sizer") {
    throw new Error("it isn't from the Drive Motor Sizer");
  }
  const names = [...new FormData(form).keys()];
  for (const name of names) {
    if (saved[name] === undefined) {
      throw new Error(`"${name}" is missing`);
    }
    const choices = [...(form.elements[name].options ?? [])];
    if (choices.length && !choices.some((o) => o.value === saved[name])) {
      throw new Error(`"${name}" has a choice that this page doesn't know`);
    }
  }

  for (const name of names) {
    form.elements[name].value = saved[name];
  }
  for (const name of Object.keys(LIMITS)) {
    showError(name);
  }
  showResults();
}

/**
 * @param {Uint8Array} bytes
 * @param {CompressionStream | DecompressionStream} stream
 * @returns {Promise<Uint8Array>} what the stream turns the bytes into
 */
async function convert(bytes, stream) {
  const output = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(output).arrayBuffer());
}

/**
 * @returns {Promise<string>} a link to this page with everything filled in:
 * JSON, compressed, in the base64 variant for URLs
 */
async function makeLink() {
  const json = new TextEncoder().encode(toJson());
  // "deflate" has a checksum, which finds links that were cut off or changed
  const bytes = await convert(json, new CompressionStream("deflate"));
  const base64 = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return `${location.origin}${location.pathname}#${base64}`;
}

async function restoreLink() {
  const base64 = location.hash
    .substring(1)
    .replaceAll("-", "+")
    .replaceAll("_", "/");
  if (!base64) {
    return;
  }
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const json = await convert(bytes, new DecompressionStream("deflate"));
    restore(new TextDecoder().decode(json));
  } catch (error) {
    console.error(error);
    showNotice("This link doesn't work. Part of it may be missing.");
  }
}

async function copyLink() {
  const link = await makeLink();
  history.replaceState(null, "", link);
  try {
    await navigator.clipboard.writeText(link);
    showNotice("Link copied. It holds everything on this page.");
  } catch (error) {
    console.error(error);
    showNotice("Couldn't copy the link. Copy it from the address bar.");
  }
}

function saveFile() {
  const link = document.createElement("a");
  const json = new Blob([toJson(2), "\n"], { type: "application/json" });
  link.href = URL.createObjectURL(json);
  // Letters and digits of any language
  const name = form.elements.name.value
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
  link.download = `${name || "robot"}-drive-motors.json`;
  link.click();
  // Not at once: the download reads it first
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/**
 * Like `restore()`, as a new step in the browser's history, so Back returns to
 * the old robot
 */
async function replaceRobot(json) {
  const old_link = await makeLink();
  restore(json);
  history.replaceState(null, "", old_link);
  history.pushState(null, "", await makeLink());
}

/**
 * Fill in a robot to start from. The motor that's being checked stays.
 */
function usePreset(name) {
  const preset = PRESETS[name];
  const robot = {
    ...JSON.parse(toJson()),
    climb_speed: "",
    mass_height: "",
    wheelbase: "",
    ...preset,
    ...SURFACES[preset.surface],
    name,
  };
  return replaceRobot(JSON.stringify(robot));
}

async function openFile(file) {
  try {
    await replaceRobot(await file.text());
  } catch (error) {
    console.error(error);
    const reason =
      error instanceof SyntaxError ? "it isn't a saved robot" : error.message;
    showNotice(`Couldn't open ${file.name}: ${reason}.`);
  }
}

/* Events */

for (const [name, units] of Object.entries(UNITS)) {
  for (const unit of Object.keys(units)) {
    form.elements[`${name}_unit`].add(new Option(unit));
  }
}

for (const surface of [...Object.keys(SURFACES), "Custom"]) {
  form.elements.surface.add(new Option(surface));
}

for (const name of Object.keys(PRESETS)) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dropdown-item";
  button.textContent = name;
  button.addEventListener("click", () => usePreset(name));
  const item = document.createElement("li");
  item.append(button);
  $("#presets").append(item);
}

// On the document, because the results' units are outside the form
document.addEventListener("input", (event) => {
  const name = event.target.name;
  if (name === "rolling" || name === "grip") {
    form.elements.surface.value = "Custom";
  }
  if (name === "surface" && event.target.value !== "Custom") {
    const surface = SURFACES[event.target.value];
    form.elements.rolling.value = surface.rolling;
    form.elements.grip.value = surface.grip;
    showError("rolling");
    showError("grip");
  }
  // While typing, only take errors away: "0" may become "0.5"
  if (LIMITS[name] && findError(name) === "") {
    showError(name);
  }
  showResults();
});

document.addEventListener("change", async (event) => {
  if (LIMITS[event.target.name]) {
    showError(event.target.name);
  }
  if (event.target.form === form) {
    // Reloading or bookmarking the page keeps the robot
    history.replaceState(null, "", await makeLink());
  }
});

form.addEventListener("submit", (event) => event.preventDefault());
$("#copy-link").addEventListener("click", copyLink);
$("#save-file").addEventListener("click", saveFile);
$("#open-file").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", (event) => {
  openFile(event.target.files[0]);
  // So that picking the same file again is a change too
  event.target.value = "";
});

// A link that's opened in this tab, or the browser's Back button
window.addEventListener("hashchange", restoreLink);

showResults();
restoreLink();
