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

// Stores CAN traffic, and draws it. Only the rows in view exist in the page, so
// drawing takes the same time however many frames are stored.

// Also in style.css
const ROW_HEIGHT = 22;

/**
 * The last `capacity` frames, in fixed memory. Each frame has a number, which
 * counts up from 0 and stays the same when older frames are dropped.
 */
class FrameLog {
  static #EXTENDED = 0b0001_0000;
  static #REMOTE = 0b0010_0000;
  static #SENT = 0b0100_0000;
  static #LENGTH = 0b0000_1111;

  constructor(capacity) {
    this.capacity = capacity;
    // The frames stored are numbers `start` to `end - 1`
    this.start = 0;
    this.end = 0;
    this.times = new Float64Array(capacity);
    this.ids = new Uint32Array(capacity);
    this.info = new Uint8Array(capacity);
    this.data = new Uint8Array(capacity * 8);
  }

  add(frame, sent, time) {
    const slot = this.end % this.capacity;
    this.times[slot] = time;
    this.ids[slot] = frame.id;
    this.info[slot] =
      frame.length |
      (frame.extended ? FrameLog.#EXTENDED : 0) |
      (frame.remote ? FrameLog.#REMOTE : 0) |
      (sent ? FrameLog.#SENT : 0);
    this.data.set(frame.data, slot * 8);
    this.end++;
    this.start = Math.max(this.start, this.end - this.capacity);
  }

  clear() {
    this.start = this.end;
  }

  /**
   * @param number - a frame's number, from `start` to `end - 1`
   * @returns the frame, with two more members: `sent` and `time`
   */
  get(number) {
    const slot = number % this.capacity;
    const info = this.info[slot];
    const length = info & FrameLog.#LENGTH;
    const remote = (info & FrameLog.#REMOTE) !== 0;
    return {
      id: this.ids[slot],
      extended: (info & FrameLog.#EXTENDED) !== 0,
      remote,
      length,
      data: Array.from(
        this.data.subarray(slot * 8, slot * 8 + (remote ? 0 : length))
      ),
      sent: (info & FrameLog.#SENT) !== 0,
      time: this.times[slot],
    };
  }
}

/**
 * The latest frame for each ID. Sent and received frames with the same ID are
 * separate: a motor can answer with the ID of the command.
 */
class LatestFrames {
  constructor() {
    this.clear();
  }

  clear() {
    this.by_key = new Map();
    // In order of ID
    this.rows = [];
  }

  add(frame, sent, time) {
    const key = `${frame.extended} ${frame.id} ${sent}`;
    let row = this.by_key.get(key);
    if (!row) {
      row = { count: 0, per_second: 0, last_count: 0 };
      this.by_key.set(key, row);
      const compare = (other) =>
        other.frame.extended - frame.extended ||
        other.frame.id - frame.id ||
        other.sent - sent;
      let low = 0;
      let high = this.rows.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (compare(this.rows[middle]) < 0) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      this.rows.splice(low, 0, row);
    }
    row.frame = frame;
    row.sent = sent;
    row.time = time;
    row.count++;
  }

  /**
   * Update each ID's frames per second
   *
   * @param seconds - time since the last call
   */
  measure(seconds) {
    for (const row of this.rows) {
      row.per_second = (row.count - row.last_count) / seconds;
      row.last_count = row.count;
    }
  }
}

/**
 * A scrolling table that creates only the rows in view
 */
class RowView {
  /**
   * @param element - the `.rows` element, which scrolls
   * @param columns - array of `{ title, width, className }`, width in CSS units
   * @param follow - keep the last row in view until the user scrolls up
   */
  constructor(element, columns, follow) {
    this.element = element;
    this.columns = columns;
    this.can_follow = follow;
    this.following = follow;
    this.first = 0;
    this.last_scroll_top = 0;
    this.rows = [];

    element.style.setProperty(
      "--columns",
      columns.map((column) => column.width).join(" ")
    );
    const header = this.#makeRow("columnheader");
    header.classList.add("rows-header");
    columns.forEach((column, i) => {
      header.children[i].textContent = column.title;
    });
    this.space = document.createElement("div");
    this.space.className = "rows-space";
    this.window = document.createElement("div");
    this.window.className = "rows-window";
    this.space.append(this.window);
    element.append(header, this.space);

    element.addEventListener("scroll", () => {
      const top = element.scrollTop;
      if (top < this.last_scroll_top) {
        this.following = false;
      }
      const bottom = element.scrollHeight - element.clientHeight;
      if (this.can_follow && top >= bottom - 1) {
        this.following = true;
      }
      this.last_scroll_top = top;
    });
  }

  #makeRow(role) {
    const row = document.createElement("div");
    row.className = "rows-row";
    row.setAttribute("role", "row");
    for (const column of this.columns) {
      const cell = document.createElement("div");
      cell.setAttribute("role", role);
      cell.className = column.className ?? "";
      row.append(cell);
    }
    return row;
  }

  /**
   * @param first - number of the first row
   * @param end - number after the last row
   * @param describe - function from a row's number to `{ cells, sent }`
   */
  draw(first, end, describe) {
    const element = this.element;
    const count = end - first;
    this.space.style.height = `${count * ROW_HEIGHT}px`;

    if (this.following) {
      element.scrollTop = element.scrollHeight;
    } else if (first !== this.first) {
      // Rows were dropped from the top: keep the same ones in view
      element.scrollTop -= (first - this.first) * ROW_HEIGHT;
    }
    this.first = first;
    this.last_scroll_top = element.scrollTop;

    const top = Math.min(Math.floor(element.scrollTop / ROW_HEIGHT), count);
    const in_view = Math.ceil(element.clientHeight / ROW_HEIGHT) + 1;
    const needed = Math.min(in_view, count - top);
    while (this.rows.length < needed) {
      const row = this.#makeRow("cell");
      this.rows.push(row);
      this.window.append(row);
    }
    this.window.style.top = `${top * ROW_HEIGHT}px`;
    this.rows.forEach((row, i) => {
      row.hidden = i >= needed;
      if (row.hidden) {
        return;
      }
      const { cells, sent } = describe(first + top + i);
      row.classList.toggle("sent", sent);
      cells.forEach((text, column) => {
        row.children[column].textContent = text;
      });
    });
    element.setAttribute("aria-rowcount", count + 1);
  }

  /**
   * Go back to the last row, or to the first if this view doesn't follow
   */
  restart() {
    this.following = this.can_follow;
    this.first = 0;
    this.element.scrollTop = 0;
    this.last_scroll_top = 0;
  }
}
