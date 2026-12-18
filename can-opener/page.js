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

// The CanOpener page: connection, traffic, sending, settings and firmware.

const FAST_SERIAL_RATE = 2000000;
// Firmware before 1.0 runs at this rate
const OLD_SERIAL_RATE = 115200;

// Bits per second for each choice of CAN bit rate
const CAN_BIT_RATES = {
  S0: 10000,
  S1: 20000,
  S2: 50000,
  S3: 100000,
  S4: 125000,
  S5: 250000,
  S6: 500000,
  S7: 800000,
  S8: 1000000,
};

// The firmware that StmDevice.flash() installs, and its answer to `V`
const LATEST_FIRMWARE = "1.0.0";
const LATEST_FIRMWARE_ANSWER = "V0010";

// Over a minute of a full 1 Mbit/s bus, in about 10 MB
const LOG_CAPACITY = 500000;

// Milliseconds between repeats of a saved message
const DEFAULT_PERIOD = 100;
const MIN_PERIOD = 5;
const MAX_PERIOD = 60000;

// How long the bus load graph goes back, in milliseconds
const GRAPH_DURATION = 10 * 60 * 1000;

const $ = (selector) => document.querySelector(selector);

// can/stm.js uses this too
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Settings and saved messages, kept in this browser. Reading or writing throws
// if the browser blocks site data: the page then works without keeping them.
const storage = {
  read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`can-opener-${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(`can-opener-${key}`, JSON.stringify(value));
    } catch (error) {
      console.warn("Couldn't store", key, error);
    }
  },
};

// ---------------------------------------------------------------------------
// Messages to the user
// ---------------------------------------------------------------------------

/**
 * Show a message in the corner for a few seconds
 */
function notify(text, { problem = true } = {}) {
  const notice = $("#notice");
  notice.classList.toggle("text-bg-danger", problem);
  notice.classList.toggle("text-bg-dark", !problem);
  notice.querySelector(".toast-body").textContent = text;
  bootstrap.Toast.getOrCreateInstance(notice).show();
}

let audio_context = null;
let last_beep = -Infinity;

/**
 * Play a short beep, at most twice a second. Does nothing unless "Beep on
 * errors" is on, or if the user hasn't interacted with the page yet: browsers
 * block sound until then.
 */
function beep() {
  const now = performance.now();
  if (
    !$("#beep").checked ||
    !navigator.userActivation.hasBeenActive ||
    now - last_beep < 500
  ) {
    return;
  }
  last_beep = now;
  audio_context ??= new AudioContext();
  const tone = audio_context.createOscillator();
  const volume = audio_context.createGain();
  tone.frequency.value = 880;
  volume.gain.value = 0.1;
  tone.connect(volume).connect(audio_context.destination);
  tone.start();
  tone.stop(audio_context.currentTime + 0.15);
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

const device = new StmDevice();
const slcan = new Slcan(
  (text) => device.write(text),
  (frame) => addFrame(frame, false),
  () => {
    addError("error");
    notify("CanOpener reported an error.");
  }
);

// "disconnected", "connecting", "connected", "upgrading", or "silent": the port
// is open but the device doesn't answer
let state = "disconnected";
// The device's answer to `V`
let firmware = null;
let disconnecting = false;
let open_port = null;

function firmwareName(answer) {
  // The last two hexadecimal digits are the major and minor version. Firmware
  // 0.1.0 answers V0000.
  return answer === "V0000"
    ? "0.1"
    : `${parseInt(answer[3], 16)}.${parseInt(answer[4], 16)}`;
}

function firmwareIsOld(answer) {
  return (
    parseInt(answer.substring(3), 16) <
    parseInt(LATEST_FIRMWARE_ANSWER.substring(3), 16)
  );
}

function setState(new_state) {
  state = new_state;
  document.body.dataset.state = state;

  const can_rate = $("#can-rate").selectedOptions[0].textContent;
  const version = firmware ? `firmware ${firmwareName(firmware)}` : "";
  const update = firmware && firmwareIsOld(firmware) ? " (update available)" : "";
  $("#status").textContent = {
    disconnected: "Not connected",
    connecting: "Connecting…",
    connected: `Connected at ${can_rate}, ${version}${update}`,
    silent: "The CanOpener doesn't answer. Check Settings.",
    upgrading: "Installing firmware…",
  }[state];

  const busy = state === "connecting" || state === "upgrading";
  const open = state === "connected" || state === "silent";
  const connect = $("#connect");
  connect.textContent = open || state === "upgrading" ? "Disconnect" : "Connect";
  connect.classList.toggle("btn-success", !open);
  connect.classList.toggle("btn-danger", open);
  connect.disabled = busy;
  $("#send").disabled = state !== "connected";
  $("#run-test").disabled = state !== "connected";
  if (state !== "connected") {
    load_test?.stop();
    stopRepeats();
  }
  for (const field of document.querySelectorAll("#saved .send, #saved .repeat")) {
    field.disabled = state !== "connected";
  }

  $("#connection-settings").disabled = state !== "disconnected";
  $("#connection-locked").hidden = state === "disconnected";
  const install = $("#install");
  install.disabled = !open;
  install.classList.toggle("btn-primary", update !== "");
  install.classList.toggle("btn-outline-primary", update === "");
  $("#install-progress").hidden = state !== "upgrading";
  if (state === "connected") {
    $("#firmware-version").textContent =
      `This CanOpener has firmware ${firmwareName(firmware)}.` +
      (update ? ` Version ${LATEST_FIRMWARE} is available.` : "");
  } else if (state === "silent") {
    $("#firmware-version").textContent =
      "The CanOpener doesn't answer. If \"Auto\" doesn't find its serial baud " +
      "rate either, install the firmware again.";
  } else if (state === "upgrading") {
    $("#firmware-version").textContent = "Keep the CanOpener plugged in.";
  } else {
    $("#firmware-version").textContent =
      "Connect a CanOpener to see its version.";
  }
  requestDraw();
}

function chosenSerialRate() {
  const choice = $("#serial-rate").value;
  if (choice === "auto") {
    return FAST_SERIAL_RATE;
  }
  return Number(choice === "custom" ? $("#custom-rate").value : choice);
}

/**
 * Let the user pick a port, open it, and open the CAN channel
 */
async function connect() {
  const rate = chosenSerialRate();
  if (!(rate > 0)) {
    notify("Enter a custom serial baud rate in Settings.");
    return;
  }

  let port;
  try {
    port = await navigator.serial.requestPort();
  } catch (error) {
    // NotFoundError: the user closed the list of ports
    if (error.name !== "NotFoundError") {
      notify(`The browser can't open serial ports here: ${error.message}`);
    }
    return;
  }

  setState("connecting");
  try {
    await port.open({ baudRate: rate });
  } catch (error) {
    console.error(error);
    setState("disconnected");
    notify(
      "Couldn't open the serial port. Close any other tab or program that " +
      "uses it, then try again."
    );
    return;
  }
  open_port = port;
  device.port = port;
  device.baudRate = rate;
  device.writer = port.writable.getWriter();
  device.reader = port.readable.getReader();
  device.connected = true;
  device.onData(handleReceivedData);
  device.startReading();
  await openChannel();
}

/**
 * Reset the device into its firmware and ask for its version, at the port's
 * rate and then, with "Auto", at the other one
 *
 * @returns its answer to `V`, or null if it doesn't answer
 */
async function findFirmware() {
  const askVersion = async () => {
    // Opening the port can put the device in its bootloader, as it does on
    // macOS
    await device.resetDevice();
    await sleep(200);
    // Ends any partial command
    await device.write("\r\r\r\r");
    const pattern = /^V[0-9A-Fa-f]{4}$/;
    const answer = await slcan.command("V", { timeout: 200, pattern });
    return answer.status === "accepted" ? answer.text : null;
  };

  const answer = await askVersion();
  if (answer || $("#serial-rate").value !== "auto" || !device.isConnected()) {
    return answer;
  }
  await device.changeBaudRate(
    device.baudRate === FAST_SERIAL_RATE ? OLD_SERIAL_RATE : FAST_SERIAL_RATE
  );
  return await askVersion();
}

/**
 * Find the device's firmware, set the CAN bit rate and open the CAN channel
 */
async function openChannel() {
  setState("connecting");
  firmware = null;
  try {
    firmware = await findFirmware();
    if (firmware) {
      for (const command of [$("#can-rate").value, "O"]) {
        const { status } = await slcan.command(command);
        if (status !== "accepted") {
          throw new Error(`"${command}" got this answer: ${status}`);
        }
      }
    }
    // The device can be unplugged at any time
    if (device.isConnected()) {
      setState(firmware ? "connected" : "silent");
    }
  } catch (error) {
    console.error(error);
    if (device.isConnected()) {
      await disconnect();
      notify("The CanOpener couldn't open the CAN channel. Try again.");
    }
  }
}

async function disconnect() {
  disconnecting = true;
  load_test?.stop();
  stopRepeats();
  if (state === "connected") {
    // Leave the bus, so the device doesn't go on acknowledging messages
    await slcan.command("C", { timeout: 200 });
  }
  await device.disconnect();
  disconnecting = false;
  await handleClosed();
}

/**
 * The port closed without the user asking for it
 */
async function handleLost() {
  if (open_port && state !== "upgrading" && !disconnecting) {
    addError("disconnected");
    await handleClosed();
    notify("The connection to the CanOpener was lost.");
  }
}

async function handleClosed() {
  device.connected = false;
  firmware = null;
  slcan.reset();
  // SerialDevice.disconnect() leaves the port open if it can't finish writing,
  // and an open port can't be opened again
  const port = open_port;
  open_port = null;
  if (port?.readable || port?.writable) {
    try {
      device.reader.releaseLock();
      device.writer.releaseLock();
      await port.close();
    } catch (error) {
      console.warn("Couldn't close the port", error);
    }
  }
  setState("disconnected");
}

// [DEV NOTE]: Call this from the browser's console to act like a device, for
// example handleReceivedData("t1232AABB\r").
function handleReceivedData(text) {
  slcan.receive(text);
}

// ---------------------------------------------------------------------------
// Firmware
// ---------------------------------------------------------------------------

async function installFirmware() {
  const bar = $("#install-progress .progress-bar");
  const showProgress = (fraction) => {
    const percent = Math.round(fraction * 100);
    bar.style.width = `${percent}%`;
    $("#install-progress").setAttribute("aria-valuenow", percent);
    $("#status").textContent = `Installing firmware… ${percent}%`;
  };

  setState("upgrading");
  showProgress(0);
  slcan.reset();
  device.error = null;
  await device.flash(showProgress);
  if (device.error || !device.isConnected()) {
    console.error(device.error);
    const reason = device.error?.message ?? "the connection was lost";
    await handleClosed();
    notify(`Installing the firmware failed: ${reason}. Connect and try again.`);
    return;
  }

  // The new firmware can run at another rate than the old one
  $("#serial-rate").value = "auto";
  $("#serial-rate").dispatchEvent(new Event("change"));
  await openChannel();
  if (state === "connected") {
    notify(`Firmware ${LATEST_FIRMWARE} is installed.`, { problem: false });
  }
}

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------

const log = new FrameLog(LOG_CAPACITY);
const latest = new LatestFrames();
// The bus load each second, as `{ time, percent }`. `percent` is null once after
// disconnecting.
let load_samples = [];
// Bits on the bus since the last sample
let bus_bits = 0;
// While paused, what the views show: the log up to frame number `end`, and a
// copy of the rows by ID and the bus load. Frames are still stored.
let paused = null;
// Every frame so far, also the cleared ones
let frame_total = 0;
let frames_per_second = 0;
let draw_requested = false;

const log_view = new RowView(
  $("#log"),
  [
    { title: "Time (s)", width: "10ch", className: "number" },
    { title: "Direction", width: "9ch" },
    { title: "ID", width: "8ch", className: "number" },
    { title: "Length", width: "6ch", className: "number" },
    { title: "Data", width: "minmax(23ch, 1fr)" },
  ],
  true
);
const id_view = new RowView(
  $("#ids"),
  [
    { title: "ID", width: "8ch", className: "number" },
    { title: "Direction", width: "9ch" },
    { title: "Count", width: "9ch", className: "number" },
    { title: "Per second", width: "10ch", className: "number" },
    { title: "Length", width: "6ch", className: "number" },
    { title: "Data", width: "minmax(23ch, 1fr)" },
  ],
  false
);

// The last load test, or null
let load_test = null;

const graph = new LoadGraph($("#graph canvas"));

const idText = (frame) => toHex(frame.id, frame.extended ? 8 : 3);
// The text for each kind of row
const DIRECTIONS = {
  received: "Received",
  sent: "Sent",
  refused: "Refused",
  "no answer": "No answer",
  error: "Error",
  disconnected: "Error",
};
// Shown as the data of an error without a message
const ERROR_TEXTS = {
  error: "The CanOpener reported an error",
  disconnected: "The connection was lost",
};
const dataText = (frame) =>
  frame.remote
    ? "Remote request"
    : frame.data.map((byte) => toHex(byte, 2)).join(" ");
const secondsText = (time) => (time / 1000).toFixed(3);

function addFrame(frame, sent) {
  const time = performance.now();
  log.add(frame, sent ? "sent" : "received", time);
  latest.add(frame, sent, time);
  bus_bits += frameBits(frame);
  frame_total++;
  requestDraw();
}

/**
 * Add an error to the log, and beep if the user wants that
 *
 * @param {string} kind - one of ROW_KINDS
 * @param frame - the message that it's about, if any
 */
function addError(kind, frame = null) {
  log.add(frame, kind, performance.now());
  beep();
  requestDraw();
}

function requestDraw() {
  if (!draw_requested) {
    draw_requested = true;
    requestAnimationFrame(draw);
  }
}

function draw() {
  draw_requested = false;
  const by_id = $("#view-ids").checked;
  $("#log").hidden = by_id;
  $("#ids").hidden = !by_id;

  const end = paused ? paused.end : log.end;
  // Pausing for long enough replaces every frame that was in view
  const start = Math.min(log.start, end);
  if (by_id) {
    const rows = paused ? paused.rows : latest.rows;
    id_view.draw(0, rows.length, (number) => {
      const { frame, sent, count, per_second } = rows[number];
      return {
        cells: [
          idText(frame),
          DIRECTIONS[sent ? "sent" : "received"],
          count.toLocaleString("en"),
          per_second.toFixed(per_second < 10 ? 1 : 0),
          frame.length,
          dataText(frame),
        ],
        color: sent ? "sent" : "",
      };
    });
  } else {
    log_view.draw(start, end, (number) => {
      const { kind, time, frame } = log.get(number);
      return {
        cells: [
          secondsText(time),
          DIRECTIONS[kind],
          frame ? idText(frame) : "",
          frame ? frame.length : "",
          frame ? dataText(frame) : ERROR_TEXTS[kind],
        ],
        color: isError(kind) ? "error" : kind === "sent" ? "sent" : "",
      };
    });
  }

  if (load_test) {
    // Also after it stops: the last answers arrive a bit later
    const { count, elapsed, percent } = load_test;
    $("#test-result").textContent =
      `Sent ${count.toLocaleString("en")} messages in ` +
      `${(elapsed / 1000).toFixed(1)} s, a load of ${percent.toFixed(0)}%`;
  }

  const rows = log.end - log.start;
  const count = rows - log.errors;
  const frames = count === 1 ? "frame" : "frames";
  $("#error-count").textContent =
    log.errors === 0
      ? ""
      : `${log.errors.toLocaleString("en")} ${log.errors === 1 ? "error" : "errors"}`;
  $("#frame-count").textContent = paused
    ? `Paused, ${(log.end - paused.end).toLocaleString("en")} new`
    : `${count.toLocaleString("en")} ${frames}, ` +
      `${Math.round(frames_per_second).toLocaleString("en")} per second`;
  $("#save").disabled = rows === 0;
  $("#latest").hidden = by_id || log_view.following || end === start;
  $("#empty").hidden = end !== start;
  $("#empty").textContent =
    state === "connected"
      ? "No frames yet. If other devices are sending, check that the CAN bit " +
        "rate in Settings matches theirs."
      : "Connect a CanOpener to watch CAN traffic.";
}

function togglePause() {
  paused = paused
    ? null
    : {
        end: log.end,
        rows: latest.rows.map((row) => ({ ...row })),
        load_samples: [...load_samples],
      };
  $("#pause").textContent = paused ? "Resume" : "Pause";
  if (!paused) {
    log_view.restart();
  }
  drawGraph();
  requestDraw();
}

function clearTraffic() {
  log.clear();
  latest.clear();
  load_samples = [];
  bus_bits = 0;
  if (paused) {
    paused = { end: log.end, rows: [], load_samples: [] };
  }
  drawGraph();
  log_view.restart();
  id_view.restart();
  requestDraw();
}

/**
 * Download the log as a CSV file. IDs start with 0x, so a spreadsheet doesn't
 * read one like 1E5 as a number.
 */
function saveTraffic() {
  const lines = ["time_s,direction,id,extended,remote,length,data\n"];
  for (let number = log.start; number < log.end; number++) {
    const { kind, time, frame } = log.get(number);
    const start = `${secondsText(time)},${kind}`;
    if (!frame) {
      lines.push(`${start},,,,,\n`);
      continue;
    }
    const data = frame.data.map((byte) => toHex(byte, 2)).join(" ");
    lines.push(
      `${start},0x${idText(frame)},${frame.extended},${frame.remote},` +
      `${frame.length},${data}\n`
    );
  }
  downloadCsv("can-log", lines);
}

const shownLoadSamples = () => paused?.load_samples ?? load_samples;

/**
 * Draw the bus load, if its graph is open
 */
function drawGraph() {
  const open = $("#show-graph").checked;
  $("#graph").hidden = !open;
  if (open) {
    const samples = shownLoadSamples();
    const percent = samples.at(-1)?.percent;
    $("#load").textContent = percent == null ? "–" : `${percent.toFixed(1)}%`;
    graph.draw(samples);
    $("#save-graph").disabled = samples.length === 0;
  }
}

/**
 * Download the points on the bus load graph as a CSV file. The times match the
 * log's. A point without a load is a gap in the line.
 */
function saveGraph() {
  const lines = ["time_s,bus_load_percent\n"];
  for (const { time, percent } of shownLoadSamples()) {
    lines.push(`${secondsText(time)},${percent?.toFixed(2) ?? ""}\n`);
  }
  downloadCsv("can-bus-load", lines);
}

/**
 * Add the bus load since the last sample
 *
 * @param time - the current time
 * @param seconds - time since the last sample
 */
function sampleLoad(time, seconds) {
  if (state === "connected" || bus_bits > 0) {
    // Frames arrive in bunches, so a full bus can seem to go a bit over 100%
    const bits_per_second = CAN_BIT_RATES[$("#can-rate").value];
    const percent = (bus_bits / seconds / bits_per_second) * 100;
    load_samples.push({ time, percent: Math.min(percent, 100) });
  } else if (load_samples.length > 0 && load_samples.at(-1).percent !== null) {
    load_samples.push({ time, percent: null });
  }
  bus_bits = 0;
  while (load_samples[0]?.time < time - GRAPH_DURATION) {
    load_samples.shift();
  }
  if (!paused) {
    drawGraph();
  }
}

function measureRates() {
  let last_time = performance.now();
  let last_total = frame_total;
  setInterval(() => {
    const now = performance.now();
    const seconds = (now - last_time) / 1000;
    frames_per_second = (frame_total - last_total) / seconds;
    latest.measure(seconds);
    sampleLoad(now, seconds);
    last_time = now;
    last_total = frame_total;
    requestDraw();
  }, 1000);
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * @returns the bytes in text such as "11 22 33", "112233" or "1 2 3"
 * @throws Error that tells the user what's wrong
 */
function parseBytes(text) {
  const bytes = [];
  for (const group of text.split(/[\s,]+/).filter((group) => group !== "")) {
    if (!/^[0-9A-Fa-f]+$/.test(group)) {
      throw new Error(`"${group}" isn't a hex number.`);
    }
    if (group.length > 2 && group.length % 2 !== 0) {
      throw new Error(`"${group}" has half a byte. Use two digits per byte.`);
    }
    for (let i = 0; i < group.length; i += 2) {
      bytes.push(parseInt(group.substring(i, i + 2), 16));
    }
  }
  if (bytes.length > 8) {
    throw new Error(`A frame holds 8 bytes at most. This is ${bytes.length}.`);
  }
  return bytes;
}

/**
 * @throws Error that tells the user what's wrong
 */
function parseId(text, extended) {
  const digits = text.trim().replace(/^0x/i, "");
  if (digits === "") {
    throw new Error("Enter an ID.");
  }
  if (!/^[0-9A-Fa-f]+$/.test(digits)) {
    throw new Error("Use hex digits only: 0 to 9 and A to F.");
  }
  const id = parseInt(digits, 16);
  if (!extended && id > 0x7ff) {
    throw new Error("IDs above 7FF need \"Extended ID\".");
  }
  if (id > 0x1fffffff) {
    throw new Error("The highest extended ID is 1FFFFFFF.");
  }
  return id;
}

function parseLength(text) {
  const length = Number(text);
  if (text === "" || !Number.isInteger(length) || length < 0 || length > 8) {
    throw new Error("Use a number from 0 to 8.");
  }
  return length;
}

/**
 * Read a field, and show what's wrong with it under the field
 *
 * @returns the value, or null if it's wrong
 */
function checkField(selector, parse) {
  const field = $(selector);
  try {
    const value = parse(field.value);
    field.classList.remove("is-invalid");
    return value;
  } catch (error) {
    field.classList.add("is-invalid");
    $(`${selector}-error`).textContent = error.message;
    return null;
  }
}

/**
 * @returns the frame in the form, or null if a field is wrong. The first wrong
 * field gets the focus.
 */
function readForm() {
  const extended = $("#extended").checked;
  const remote = $("#remote").checked;
  const id = checkField("#message-id", (text) => parseId(text, extended));
  const data = remote ? [] : checkField("#data", parseBytes);
  const length = remote ? checkField("#length", parseLength) : data?.length;
  if (id === null || data === null || length === null) {
    $("#send-form .is-invalid").focus();
    return null;
  }
  return { id, extended, remote, length, data };
}

function fillForm(frame, name) {
  $("#message-id").value = idText(frame);
  $("#extended").checked = frame.extended;
  $("#remote").checked = frame.remote;
  $("#data").value = frame.remote ? "" : dataText(frame);
  $("#length").value = frame.length;
  $("#name").value = name;
  showDataOrLength();
  for (const field of document.querySelectorAll("#send-form .is-invalid")) {
    field.classList.remove("is-invalid");
  }
}

function showDataOrLength() {
  const remote = $("#remote").checked;
  $("#data-group").hidden = remote;
  $("#length-group").hidden = !remote;
}

async function sendFrame(frame) {
  const { status } = await slcan.command(encodeFrame(frame), {
    onAccepted: () => addFrame(frame, true),
  });
  if (status === "refused") {
    addError(status, frame);
    notify(`CanOpener refused the message with ID ${idText(frame)}.`);
  } else if (status === "no answer" && state === "connected") {
    addError(status, frame);
    notify("The CanOpener didn't answer. The message may not have been sent.");
  }
}

/**
 * @returns the number in a field's text
 * @throws Error that tells the user what's wrong
 */
function parseWholeNumber(text, min, max) {
  const number = Number(text);
  if (text === "" || !Number.isInteger(number) || number < min || number > max) {
    throw new Error(`Use ${min} to ${max}.`);
  }
  return number;
}

function startLoadTest() {
  const percent = checkField("#test-percent", (text) =>
    parseWholeNumber(text, 1, 100)
  );
  const id = checkField("#test-id", (text) => parseId(text, true));
  const seconds = checkField("#test-seconds", (text) =>
    parseWholeNumber(text, 1, 600)
  );
  if (percent === null || id === null || seconds === null) {
    $("#load-test .is-invalid").focus();
    return;
  }

  load_test = new LoadTest(slcan, {
    id,
    percent,
    duration: seconds * 1000,
    can_rate: CAN_BIT_RATES[$("#can-rate").value],
    serial_rate: device.baudRate,
    onSent: (frame) => addFrame(frame, true),
    onStopped: (frame, status) => {
      showTestRunning();
      requestDraw();
      if (frame) {
        addError(status, frame);
        notify(
          status === "refused"
            ? "The load test stopped. The CanOpener refused a message."
            : "The load test stopped. The CanOpener stopped answering."
        );
      }
    },
  });
  // To see the load
  $("#show-graph").checked = true;
  drawGraph();
  load_test.start();
  showTestRunning();
}

function showTestRunning() {
  const button = $("#run-test");
  button.textContent = load_test.running ? "Stop" : "Start";
  button.classList.toggle("btn-danger", load_test.running);
  button.classList.toggle("btn-primary", !load_test.running);
  $("#load-test .fields").disabled = load_test.running;
}

// Each is { name, frame, period }, where `frame` is what encodeFrame() returns.
// `period` is how often to repeat it in milliseconds, if the user chose that.
let saved_messages = storage.read("messages", []);
// The timer of each saved message that's repeating
const repeats = new Map();

const parsePeriod = (text) => parseWholeNumber(text, MIN_PERIOD, MAX_PERIOD);

/**
 * Send a saved message now, and then once every period
 */
function startRepeat(message) {
  stopRepeat(message);
  const frame = decodeFrame(message.frame);
  const onAnswer = (status) => {
    if (status === "accepted") {
      addFrame(frame, true);
    } else if (repeats.has(message)) {
      stopRepeat(message);
      showSavedMessages();
      addError(status, frame);
      const answer =
        status === "refused" ? "refused it" : "stopped answering";
      notify(
        `Stopped repeating the message with ID ${idText(frame)}. The ` +
        `CanOpener ${answer}.`
      );
    }
  };
  const send = () => {
    // This can find that the CanOpener stopped answering, which stops the repeat
    const unanswered = slcan.countUnanswered();
    // This many of the longest messages fit in the CanOpener's 2 KB serial
    // buffer. It's more than a load test uses, so that repeats go on during one.
    if (repeats.has(message) && unanswered < 72) {
      slcan.post([{ command: message.frame, onAnswer }]);
    }
  };
  repeats.set(message, startTimer(send, message.period ?? DEFAULT_PERIOD));
  send();
}

function stopRepeat(message) {
  stopTimer(repeats.get(message));
  repeats.delete(message);
}

function stopRepeats() {
  if (repeats.size > 0) {
    for (const message of [...repeats.keys()]) {
      stopRepeat(message);
    }
    showSavedMessages();
  }
}

function saveMessage() {
  const frame = readForm();
  if (frame) {
    addMessage($("#name").value.trim(), frame);
    storeMessages();
  }
}

/**
 * Add a message to the saved ones. It replaces a saved message with the same
 * name, or without a name, the same frame. That one stops repeating, but keeps
 * its period unless there's a new one.
 */
function addMessage(name, frame, period) {
  const message = { name, frame: encodeFrame(frame), period };
  const index = saved_messages.findIndex((other) =>
    message.name
      ? other.name === message.name
      : !other.name && other.frame === message.frame
  );
  if (index === -1) {
    saved_messages.push(message);
  } else {
    stopRepeat(saved_messages[index]);
    message.period ??= saved_messages[index].period;
    saved_messages[index] = message;
  }
}

function storeMessages() {
  storage.write("messages", saved_messages);
  showSavedMessages();
}

/**
 * Download the saved messages as a CSV file, with the same columns as the log's
 */
function downloadMessages() {
  const lines = ["name,id,extended,remote,length,data,repeat_ms\n"];
  for (const message of saved_messages) {
    const frame = decodeFrame(message.frame);
    const data = frame.data.map((byte) => toHex(byte, 2)).join(" ");
    lines.push(
      `${toCsvField(message.name)},0x${idText(frame)},${frame.extended},` +
      `${frame.remote},${frame.length},${data},${message.period ?? ""}\n`
    );
  }
  downloadCsv("can-messages", lines);
}

/**
 * @param {string} text - a CSV file with a message in each row. Only the
 * columns `name` and `id` have to be there. `length` is for remote requests
 * only: other messages have the length of their data.
 * @returns an array of `{ name, frame, period }`
 * @throws Error that tells the user what's wrong, and on which line
 */
function parseMessages(text) {
  const parseFlag = (field, name) => {
    // A spreadsheet changes true to TRUE
    const value = field.toLowerCase();
    if (value !== "" && value !== "true" && value !== "false") {
      throw new Error(`"${name}" is "${field}". Use true or false.`);
    }
    return value === "true";
  };

  const rows = parseCsv(text);
  if (rows.length === 0) {
    throw new Error("It has no messages.");
  }
  if (!("name" in rows[0].fields && "id" in rows[0].fields)) {
    throw new Error("Its first line must name the columns, such as: name,id,data");
  }
  return rows.map(({ line, fields }) => {
    const { name, id, extended = "", remote = "", length = "", data = "" } = fields;
    const { repeat_ms = "" } = fields;
    try {
      const frame = {
        extended: parseFlag(extended, "extended"),
        remote: parseFlag(remote, "remote"),
      };
      frame.id = parseId(id, frame.extended);
      frame.data = frame.remote ? [] : parseBytes(data);
      frame.length = frame.remote ? parseLength(length || "0") : frame.data.length;
      const period = repeat_ms === "" ? undefined : parsePeriod(repeat_ms);
      return { name, frame, period };
    } catch (error) {
      throw new Error(`Line ${line}: ${error.message}`);
    }
  });
}

/**
 * Add a file's messages to the saved ones, or none of them if one is wrong
 */
async function loadMessages(file) {
  let messages;
  try {
    messages = parseMessages(await file.text());
  } catch (error) {
    notify(`Couldn't load ${file.name}. ${error.message}`);
    return;
  }
  for (const { name, frame, period } of messages) {
    addMessage(name, frame, period);
  }
  storeMessages();
  const count = messages.length;
  notify(`Loaded ${count} ${count === 1 ? "message" : "messages"}.`, {
    problem: false,
  });
}

/**
 * @returns the line under a saved message, which repeats it
 */
function makeRepeatControls(message, label) {
  const controls = $("#repeat-template").content.cloneNode(true);
  const repeat = controls.querySelector(".repeat");
  repeat.checked = repeats.has(message);
  repeat.disabled = state !== "connected";
  repeat.setAttribute("aria-label", `Repeat ${label}`);
  repeat.addEventListener("change", () =>
    repeat.checked ? startRepeat(message) : stopRepeat(message)
  );

  const period = controls.querySelector(".period");
  const problem = controls.querySelector(".invalid-feedback");
  period.value = message.period ?? DEFAULT_PERIOD;
  period.setAttribute("aria-label", `Milliseconds between repeats of ${label}`);
  period.addEventListener("change", () => {
    try {
      message.period = parsePeriod(period.value);
      period.classList.remove("is-invalid");
    } catch (error) {
      problem.textContent = `${error.message} It's still ` +
        `${message.period ?? DEFAULT_PERIOD}.`;
      period.classList.add("is-invalid");
      return;
    }
    storage.write("messages", saved_messages);
    if (repeats.has(message)) {
      startRepeat(message);
    }
  });
  return controls;
}

function showSavedMessages() {
  $("#saved-empty").hidden = saved_messages.length > 0;
  $("#download-messages").disabled = saved_messages.length === 0;
  $("#saved").replaceChildren(
    ...saved_messages.map((message) => {
      const frame = decodeFrame(message.frame);
      const summary = `${idText(frame)}  ${dataText(frame)}`;
      const label = message.name || summary;

      const send = document.createElement("button");
      send.type = "button";
      send.className = "send btn btn-success btn-sm";
      send.textContent = "Send";
      send.setAttribute("aria-label", `Send ${label}`);
      send.disabled = state !== "connected";
      send.addEventListener("click", () => sendFrame(frame));

      const text = document.createElement("button");
      text.type = "button";
      text.className = "message";
      text.title = "Edit";
      text.textContent = message.name;
      const frame_text = document.createElement("span");
      frame_text.className = "frame-text";
      frame_text.textContent = summary;
      text.append(frame_text);
      text.addEventListener("click", () => fillForm(frame, message.name));

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn-close btn-sm";
      remove.setAttribute("aria-label", `Delete ${label}`);
      remove.addEventListener("click", () => {
        if (confirm(`Delete "${label}"?`)) {
          stopRepeat(message);
          saved_messages = saved_messages.filter((other) => other !== message);
          storeMessages();
        }
      });

      const item = document.createElement("li");
      item.append(send, text, remove, makeRepeatControls(message, label));
      return item;
    })
  );
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function restoreSettings() {
  for (const selector of ["#can-rate", "#serial-rate", "#custom-rate"]) {
    const field = $(selector);
    const key = selector.substring(1);
    field.value = storage.read(key, field.value);
    field.addEventListener("change", () => storage.write(key, field.value));
  }
  const beep_switch = $("#beep");
  beep_switch.checked = storage.read("beep", false);
  beep_switch.addEventListener("change", () =>
    storage.write("beep", beep_switch.checked)
  );
  const show_graph = $("#show-graph");
  show_graph.checked = storage.read("graph", false);
  show_graph.addEventListener("change", () => {
    storage.write("graph", show_graph.checked);
    drawGraph();
  });

  const showCustomRate = () => {
    $("#custom-rate").hidden = $("#serial-rate").value !== "custom";
  };
  $("#serial-rate").addEventListener("change", showCustomRate);
  showCustomRate();
}

function start() {
  restoreSettings();
  $("#install").textContent = `Install firmware ${LATEST_FIRMWARE}`;
  showDataOrLength();
  showSavedMessages();
  setState("disconnected");
  drawGraph();
  measureRates();

  // SerialDevice disconnects by itself when reading fails
  device.onDisconnect(handleLost);
  if ("serial" in navigator) {
    // The port was unplugged
    navigator.serial.addEventListener("disconnect", (event) => {
      if (event.target === device.port) {
        device.port = null;
        handleLost();
      }
    });
  } else {
    $("#connect").disabled = true;
    $("#status").textContent =
      "This browser can't use serial ports. Try Chrome or Edge on a computer.";
  }
  window.addEventListener("beforeunload", (event) => {
    if (state === "upgrading") {
      event.preventDefault();
    }
  });

  $("#connect").addEventListener("click", () =>
    state === "disconnected" ? connect() : disconnect()
  );
  $("#install").addEventListener("click", installFirmware);

  $("#view-log").addEventListener("change", requestDraw);
  $("#view-ids").addEventListener("change", requestDraw);
  $("#pause").addEventListener("click", togglePause);
  $("#clear").addEventListener("click", clearTraffic);
  $("#save").addEventListener("click", saveTraffic);
  $("#save-graph").addEventListener("click", saveGraph);
  $("#latest").addEventListener("click", () => {
    log_view.restart();
    requestDraw();
  });
  for (const view of [$("#log"), $("#ids")]) {
    view.addEventListener("scroll", requestDraw);
    new ResizeObserver(requestDraw).observe(view);
  }

  $("#send-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const frame = state === "connected" ? readForm() : null;
    if (frame) {
      sendFrame(frame);
    }
  });
  $("#show-load-test").addEventListener("change", (event) => {
    $("#load-test").hidden = !event.target.checked;
    // Its Stop button is gone too
    load_test?.stop();
  });
  $("#load-test").addEventListener("submit", (event) => {
    event.preventDefault();
    if (load_test?.running) {
      load_test.stop();
    } else if (state === "connected") {
      startLoadTest();
    }
  });
  $("#save-message").addEventListener("click", saveMessage);
  $("#download-messages").addEventListener("click", downloadMessages);
  $("#load-messages").addEventListener("click", () => $("#messages-file").click());
  $("#messages-file").addEventListener("change", async (event) => {
    await loadMessages(event.target.files[0]);
    // So that choosing the same file again loads it again
    event.target.value = "";
  });
  $("#remote").addEventListener("change", showDataOrLength);
  // Check a field as the user types, once it has something in it
  const checkId = () => {
    if ($("#message-id").value !== "") {
      checkField("#message-id", (text) => parseId(text, $("#extended").checked));
    }
  };
  $("#message-id").addEventListener("input", checkId);
  $("#extended").addEventListener("change", checkId);
  $("#data").addEventListener("input", () => checkField("#data", parseBytes));
  $("#length").addEventListener("input", () =>
    checkField("#length", parseLength)
  );
}

start();
