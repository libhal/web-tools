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

// The slcan protocol: frames as text, and commands with their answers.
//
// A frame is an object with these members:
//
// - id: number
// - extended: whether the ID has 29 bits rather than 11
// - remote: whether it's a remote frame, which asks for data and holds none
// - length: number of data bytes, 0 to 8
// - data: array of bytes, empty for a remote frame

const FRAME_PATTERN =
  /^(?:[tr]([0-9A-Fa-f]{3})|[TR]([0-9A-Fa-f]{8}))([0-8])((?:[0-9A-Fa-f]{2})*)/;

function toHex(value, digits) {
  return value.toString(16).toUpperCase().padStart(digits, "0");
}

/**
 * @param {string} line - a line from the device, without its `\r`
 * @returns the frame, or null if the line isn't a complete frame
 */
function decodeFrame(line) {
  const match = FRAME_PATTERN.exec(line);
  if (!match) {
    return null;
  }
  const letter = line[0];
  const remote = letter === "r" || letter === "R";
  const length = Number(match[3]);
  const data = [];
  if (!remote) {
    if (match[4].length < length * 2) {
      return null;
    }
    for (let i = 0; i < length; i++) {
      data.push(parseInt(match[4].substring(i * 2, i * 2 + 2), 16));
    }
  }
  return {
    id: parseInt(match[1] ?? match[2], 16),
    extended: letter === "T" || letter === "R",
    remote,
    length,
    data,
  };
}

/**
 * @returns {string} the command that sends a frame, without its `\r`
 */
function encodeFrame(frame) {
  const letter = frame.remote ? "r" : "t";
  const id = toHex(frame.id, frame.extended ? 8 : 3);
  const data = frame.data.map((byte) => toHex(byte, 2)).join("");
  return (frame.extended ? letter.toUpperCase() : letter) + id + frame.length + data;
}

/**
 * Splits what the device sends into frames and answers.
 *
 * The device answers each command with a line, usually an empty one, or with a
 * bell (`\x07`) if it refuses the command. It answers in order, so an answer
 * belongs to the oldest command without one. Frames can arrive in between.
 */
class Slcan {
  /**
   * @param write - async function that sends text to the device
   * @param onFrame - called with each frame from the device
   * @param onError - called when a bell arrives with no command waiting
   */
  constructor(write, onFrame, onError) {
    this.write = write;
    this.onFrame = onFrame;
    this.onError = onError;
    this.partial = "";
    // The commands without an answer yet, oldest first. `finish` gets the
    // answer.
    this.unanswered = [];
    this.last_command = Promise.resolve();
  }

  /**
   * Send a command and wait for its answer
   *
   * @param {string} command - the command, without its `\r`
   * @param options.timeout - milliseconds to wait for the answer
   * @param options.pattern - skip answers that don't match this
   * @param options.onAccepted - called as soon as the device accepts the
   * command, before any frame that follows the answer is handled
   * @returns `status`: "accepted", "refused" or "no answer", and `text`: the
   * answer's text
   */
  command(command, { timeout = 1000, pattern = null, onAccepted = null } = {}) {
    this.last_command = this.last_command.then(
      () =>
        new Promise((resolve) => {
          const finish = (answer) => {
            clearTimeout(timer);
            resolve(answer);
          };
          const sent = { pattern, onAccepted, finish };
          // The commands before it weren't answered either
          const timer = setTimeout(
            () => this.#giveUp(this.unanswered.indexOf(sent) + 1),
            timeout
          );
          this.unanswered.push(sent);
          this.write(command + "\r");
        })
    );
    return this.last_command;
  }

  /**
   * Send commands together, without waiting for each answer. This is much
   * faster than command(), but too many unanswered commands overflow the
   * device's serial buffer: check countUnanswered() first.
   *
   * @param commands - array of `{ command, onAnswer }`. `onAnswer` is called
   * with "accepted", "refused" or "no answer", before any frame that follows
   * the answer is handled.
   */
  post(commands) {
    const deadline = performance.now() + 2000;
    for (const { onAnswer } of commands) {
      const finish = ({ status }) => onAnswer(status);
      this.unanswered.push({ deadline, finish });
    }
    this.write(commands.map(({ command }) => command + "\r").join(""));
  }

  /**
   * @returns how many commands the device hasn't answered yet. If it should have
   * answered a posted one by now, all of them get "no answer" first: a later
   * answer would otherwise go to the wrong command.
   */
  countUnanswered() {
    if (this.unanswered[0]?.deadline < performance.now()) {
      this.#giveUp(this.unanswered.length);
    }
    return this.unanswered.length;
  }

  /**
   * Forget a partial line, and stop waiting for answers. Call this when the
   * port closes.
   */
  reset() {
    this.partial = "";
    this.#giveUp(this.unanswered.length);
  }

  // Stop waiting for the oldest commands' answers
  #giveUp(count) {
    for (const { finish } of this.unanswered.splice(0, count)) {
      finish({ status: "no answer", text: "" });
    }
  }

  /**
   * Handle text from the device. A read can hold several lines, or part of one.
   */
  receive(text) {
    const pending = this.partial + text;
    let start = 0;
    for (let i = this.partial.length; i < pending.length; i++) {
      const refused = pending[i] === "\x07";
      if (!refused && pending[i] !== "\r") {
        continue;
      }
      const line = pending.substring(start, i);
      start = i + 1;
      const frame = refused ? null : decodeFrame(line);
      if (frame) {
        this.onFrame(frame);
      } else {
        this.#answer(refused, line);
      }
    }
    this.partial = pending.substring(start);
    // Longer than any line: noise, from a wrong serial rate for example
    if (this.partial.length > 64) {
      this.partial = "";
    }
  }

  #answer(refused, text) {
    if (this.unanswered.length === 0) {
      if (refused) {
        this.onError();
      }
      return;
    }
    const { pattern, onAccepted, finish } = this.unanswered[0];
    if (pattern && !pattern.test(text)) {
      return;
    }
    this.unanswered.shift();
    if (!refused) {
      onAccepted?.();
    }
    finish({ status: refused ? "refused" : "accepted", text });
  }
}
