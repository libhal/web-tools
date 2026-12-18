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
 * @returns {number} how many bits a frame takes on the bus, including its stuff
 * bits and the 3 bits that follow each frame
 */
function frameBits(frame) {
  const bits = [];
  const add = (value, count) => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Start of frame
  add(0, 1);
  if (frame.extended) {
    add(frame.id >>> 18, 11);
    // Substitute remote request, and ID extension
    add(0b11, 2);
    add(frame.id, 18);
  } else {
    add(frame.id, 11);
  }
  add(frame.remote ? 1 : 0, 1);
  // Reserved bits. In a standard frame, the first one is the ID extension.
  add(0, 2);
  add(frame.length, 4);
  for (const byte of frame.data) {
    add(byte, 8);
  }
  let crc = 0;
  for (const bit of bits) {
    const divide = bit !== crc >> 14;
    crc = (crc << 1) & 0x7fff;
    if (divide) {
      crc ^= 0x4599;
    }
  }
  add(crc, 15);

  // After five equal bits, the sender adds an opposite one. It counts toward
  // the next five.
  let stuff_bits = 0;
  let last = null;
  let equal = 0;
  for (const bit of bits) {
    equal = bit === last ? equal + 1 : 1;
    last = bit;
    if (equal === 5) {
      stuff_bits++;
      last = 1 - bit;
      equal = 1;
    }
  }
  // CRC delimiter, acknowledgment (2), end of frame (7) and the gap (3)
  return bits.length + stuff_bits + 13;
}

/**
 * Draws the bus load over time
 */
class LoadGraph {
  #chart;

  constructor(canvas) {
    this.#chart = new Chart(canvas, {
      type: "line",
      data: {
        datasets: [
          {
            data: [],
            borderColor: "#0d6efd",
            backgroundColor: "#0d6efd",
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: {
        animation: false,
        maintainAspectRatio: false,
        // Point anywhere above or below the line to read it
        interaction: { mode: "nearest", axis: "x", intersect: false },
        scales: {
          x: {
            type: "linear",
            title: { display: true, text: "Time (s)" },
            ticks: { includeBounds: false, maxRotation: 0 },
            grid: { display: false },
          },
          y: {
            min: 0,
            max: 100,
            ticks: { maxTicksLimit: 6, callback: (value) => `${value}%` },
            grid: { color: "#e4e7ea" },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false,
            callbacks: {
              title: ([point]) => `${point.parsed.x.toFixed(1)} s`,
              label: (point) => `Bus load: ${point.parsed.y.toFixed(1)}%`,
            },
          },
        },
      },
    });
  }

  /**
   * @param samples - array of `{ time, percent }`. A `percent` of null leaves a
   * gap in the line.
   */
  draw(samples) {
    const points = samples.map(({ time, percent }) => ({
      x: time / 1000,
      y: percent,
    }));
    this.#chart.data.datasets[0].data = points;
    const { x, y } = this.#chart.options.scales;
    x.min = points.at(0)?.x;
    x.max = points.at(-1)?.x;
    // The whole range makes a quiet bus a flat line, so zoom in on it
    const highest = Math.max(0, ...points.map((point) => point.y));
    y.max = [10, 25, 50, 100].find((limit) => highest <= limit);
    this.#chart.update();
  }
}
