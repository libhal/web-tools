<div align="center">

<img src="resources/images/libhal-160.png" alt="" width="120" height="120" />

# libhal web tools

They run in your browser, with nothing to install.

**[Open the web tools](https://libhal.github.io/web-tools/)**

</div>

## Connect to a device

These need a browser that can open serial ports: use Chrome or Edge on a
computer.

| Tool | What it does |
| --- | --- |
| **[CanOpener](https://libhal.github.io/web-tools/can-opener/)** | Watch and send CAN messages with a CanOpener USB adapter, and update its firmware. [Older version](https://libhal.github.io/web-tools/can/) |
| **[Web Serial](https://libhal.github.io/web-serial/)** | A serial terminal for your microcontroller. It has [its own repository](https://github.com/libhal/web-serial). |
| **[STM32 Flasher](https://libhal.github.io/web-tools/stm-flasher/)** | Install CMSIS-DAP debugger or CanOpener firmware on a libhal STM32 board, or erase it. |

## Choose a motor

| Tool | What it does |
| --- | --- |
| **[Motor Torque Curve](https://libhal.github.io/web-tools/motor-torque/)** | Plot a motor's speed and current against its torque from its ratings, and share the curve as a link. |
| **[Drive Motor Sizer](https://libhal.github.io/web-tools/drive-motor-sizer/)** | Work out how strong and fast a wheeled robot's motors need to be, and check a motor against that. |

## Work on the tools

Each tool is a folder of plain HTML, CSS and JavaScript, with no build step. To
try your changes, start a web server in this folder and open
<http://localhost:8000>:

```bash
python3 -m http.server 8000
```

The website updates on its own when a change is merged into `main`.

## How we use AI

We describe it with the [0rwx framework](https://0rwx.com/), which has four
levels: AI:0, AI:R, AI:W and AI:X. Which one a tool needs depends on what
happens to its users if the code is wrong or slow.

**AI:X for simple tools**, such as calculators and visualizers. AI writes the
code, and a person may not have read all of it. A person still tries the tool
before it's merged. Mistakes here are easy to notice and fix, and don't damage
anything.

**AI:W where review matters to our users.** AI may write the code, but a person
reads it before it's merged. That's for:

- **Code that flashes or updates a device.** A mistake can leave someone's board
  not working, and trying it on one board doesn't show every way it can fail.
- **Tools that have to be fast.** For example, a logic analyzer may hold millions
  of samples and has to redraw them smoothly with every scroll and zoom. Slow
  code can look fine with a small recording, then freeze or run out of memory
  with a real one. Reading the code shows whether it does too much work for each
  redraw.

If you aren't sure which one fits, choose AI:W.

## Links

[libhal documentation](https://libhal.github.io/) ·
[Report a problem](https://github.com/libhal/web-tools/issues) ·
[License: Apache 2.0](LICENSE)
