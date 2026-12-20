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

/**
 * Sends messages with one ID to keep the bus as busy as asked, or as busy as
 * the CanOpener can
 */
class LoadTest {
  #slcan;
  #options;
  #target_bits;
  #max_unanswered;
  #timer = null;
  #start_time = null;
  #last_time = null;
  // Bits that may be sent now to reach the load
  #allowed_bits = 0;
  #sent_bits = 0;
  #next = 0;

  // Messages that the CanOpener has accepted
  count = 0;

  /**
   * @param slcan - sends the messages
   * @param options.id - the messages' ID. It's an extended one if it has to be.
   * @param options.percent - the bus load to aim for
   * @param options.duration - how long to send for, in milliseconds
   * @param options.can_rate - the bus's bits per second
   * @param options.serial_rate - the serial port's baud rate
   * @param options.onSent - called with each message that's accepted
   * @param options.onStopped - called once when it stops. If that's because of a
   * message, it gets the message and "refused" or "no answer".
   */
  constructor(slcan, options) {
    this.#slcan = slcan;
    this.#options = options;
    this.#target_bits = (options.can_rate / 1000) * (options.percent / 100);

    // The CanOpener answers a message once it has left its 2 KB serial buffer,
    // so limiting how many are unanswered keeps that buffer from overflowing.
    // On a slow bus or port, 20 ms of messages is enough to keep it busy.
    const message = this.#makeFrame(0);
    const serial_bits = (encodeFrame(message).length + 1) * 10;
    const per_second = Math.min(
      options.can_rate / frameBits(message),
      options.serial_rate / serial_bits
    );
    this.#max_unanswered = Math.min(64, Math.max(2, Math.ceil(per_second / 50)));
  }

  start() {
    this.#start_time = performance.now();
    this.#last_time = this.#start_time;
    this.#timer = startTimer(() => this.#send(), 4);
  }

  stop(frame = null, status = null) {
    if (this.running) {
      stopTimer(this.#timer);
      this.#timer = null;
      this.#last_time = performance.now();
      this.#options.onStopped(frame, status);
    }
  }

  get running() {
    return this.#timer !== null;
  }

  /** Milliseconds it has run for */
  get elapsed() {
    return this.#last_time - this.#start_time;
  }

  /** The bus load of the accepted messages so far, in percent */
  get percent() {
    const bus_bits = (this.#options.can_rate / 1000) * this.elapsed;
    return bus_bits > 0 ? (this.#sent_bits / bus_bits) * 100 : 0;
  }

  // Each message has a counter, so a receiver can tell whether it missed any
  #makeFrame(number) {
    const data = new Array(8).fill(0);
    for (let i = 0; i < 4; i++) {
      data[i] = (number >>> (24 - i * 8)) & 0xff;
    }
    const { id } = this.#options;
    return { id, extended: id > 0x7ff, remote: false, length: 8, data };
  }

  #send() {
    const now = performance.now();
    this.#allowed_bits += (now - this.#last_time) * this.#target_bits;
    this.#last_time = now;
    if (this.elapsed >= this.#options.duration) {
      this.stop();
      return;
    }

    let room = this.#max_unanswered - this.#slcan.countUnanswered();
    const messages = [];
    while (room > 0 && this.#allowed_bits > 0) {
      const frame = this.#makeFrame(this.#next);
      const bits = frameBits(frame);
      this.#next++;
      this.#allowed_bits -= bits;
      room--;
      messages.push({
        command: encodeFrame(frame),
        onAnswer: (status) => this.#handleAnswer(status, frame, bits),
      });
    }
    // What the CanOpener can't keep up with isn't made up for later
    this.#allowed_bits = Math.min(this.#allowed_bits, 0);
    // countUnanswered() can find that the CanOpener stopped answering
    if (messages.length > 0 && this.running) {
      this.#slcan.post(messages);
    }
  }

  #handleAnswer(status, frame, bits) {
    if (status === "accepted") {
      this.count++;
      this.#sent_bits += bits;
      this.#options.onSent(frame);
    } else {
      this.stop(frame, status);
    }
  }
}
