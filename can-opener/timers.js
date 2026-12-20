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

// Timers for sending messages. While the page is hidden, browsers call its own
// timers about once a second. A worker's timers slow down much less: Chrome
// calls them 15 to 20 times a second.
const timer_worker = new Worker("timer-worker.js");
const timer_callbacks = new Map();
let last_timer = 0;

timer_worker.addEventListener("message", (event) => {
  timer_callbacks.get(event.data)?.();
});

/**
 * Call a function repeatedly
 *
 * @param period - milliseconds between calls. Browsers use 4 or more.
 * @returns the timer, for stopTimer()
 */
function startTimer(callback, period) {
  const timer = ++last_timer;
  timer_callbacks.set(timer, callback);
  timer_worker.postMessage({ timer, period });
  return timer;
}

function stopTimer(timer) {
  timer_callbacks.delete(timer);
  timer_worker.postMessage({ timer, period: null });
}
