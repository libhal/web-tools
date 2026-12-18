// How much of the formulas' unit is in each of the other units
const UNITS = {
    "kg": 1, "lbs": 0.45359237, "g": 0.001,
    "m": 1, "in": 0.0254, "ft": 0.3048,
    "m/s": 1, "ft/s": 0.3048,
    "m/s^2": 1, "ft/s^2": 0.3048,
    "min": 1, "hrs": 60,
    "rad/s": 1, "rev/min": 2 * Math.PI / 60,
    "Nm": 1, "kgf-cm": 0.0980665, "ozf-in": 0.00706155,
    "W": 1, "hp": 745.7,
};

// Holds the inputs and every unit. A shared link has the same names and values.
const form = document.getElementById("inputs");

// Factor for a field's chosen unit, or 1 if the field has no choice of units
function unitOf(name) {
    const select = form.elements[`${name}_unit`];
    return select ? UNITS[select.value] : 1;
}

function read(name) {
    return parseFloat(form.elements[name].value) * unitOf(name);
}

// Empty until every input that the value depends on is filled in
function toText(value) {
    return Number.isFinite(value) ? String(Number(value.toPrecision(6))) : "";
}

function calculate() {
    const inputs = {};
    for (const name of ["total_mass", "num_wheels", "wheel_rad", "lin_velocity",
        "max_incline", "supply_voltage", "acceleration", "op_time", "efficiency"]) {
        inputs[name] = read(name);
    }

    const angular_velocity = inputs.lin_velocity / inputs.wheel_rad;
    const incline = inputs.max_incline * Math.PI / 180;
    const torque = (inputs.acceleration + 9.81 * Math.sin(incline)) *
        inputs.total_mass * inputs.wheel_rad / inputs.num_wheels *
        (100 / inputs.efficiency);
    const power = torque * angular_velocity;
    const max_current = power / inputs.supply_voltage;
    const battery_pack = max_current * inputs.op_time / 60;

    const results = { angular_velocity, torque, power, max_current, battery_pack };
    for (const [name, value] of Object.entries(results)) {
        document.getElementById(name).textContent = toText(value / unitOf(name));
    }

    // The formulas, in their own units
    const values = { ...inputs, ...results };
    for (const element of document.querySelectorAll("[data-value]")) {
        element.textContent = toText(values[element.dataset.value]);
    }
}

function shareResults() {
    const link = new URL(window.location.href);
    link.search = new URLSearchParams(new FormData(form));
    navigator.clipboard.writeText(link.href);
}

for (const [name, value] of new URLSearchParams(window.location.search)) {
    if (form.elements[name]) {
        form.elements[name].value = value;
    }
}
// Covers every field and unit, including the results' units outside the form
document.addEventListener("input", calculate);
calculate();
