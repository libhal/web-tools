# webtools
A tools to help with calculations for embedded software development, robotics, electrical engineering with the goal of being easy to use, interactive, and sharable, 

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
