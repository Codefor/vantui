# Reproducing AntmJS/vantui #725

The [report](https://github.com/AntmJS/vantui/issues/725) uses `show=true`, `name="slide-up"`, an enter duration of 300 ms and a leave duration of 500 ms. The app sets `show` to false 300 ms after mount. The timers start **after two animation frames**, so the precise order near 300 ms depends on the frame boundary.

## Run in a fresh checkout

Use Node.js 20+ with npm. The browser check uses the locally installed Google Chrome in headless mode. The test page and all its JavaScript modules are served in memory through Playwright. No service needs to be running.

```sh
git clone -b transition-replay https://github.com/Codefor/vantui.git transition-725
cd transition-725/verification/transition-725
npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
mkdir orig modified
git -C ../.. archive a5818d35bdf6a0fcd8139c1bfe1c19b54029c267 packages/vantui | tar -x -C orig
git -C ../.. archive 74eaf80db4ad42f76a5e164442ec3c2418344ccd packages/vantui | tar -x -C modified
node probe.cjs orig
# The baseline should exit 1 with 19 failing checks. Continue with the patch.
node probe.cjs modified
node browser.cjs
```

## What the probes cover

- `probe.cjs` bundles the original hook and Transition from the selected checkout. React 18.2 and react-test-renderer run with 16 ms frames and a deterministic clock. Here the View is a stub host element. We test interruption around the boundary, rapid reopening, native completion racing with the fallback, unmount, unchanged visibility and numeric, string and split durations. See [original](orig.txt) and [patched](modified.txt) for every assertion group.
- `browser.cjs` uses React DOM 18.2, the Taro 3.5.7 H5 React wrapper and its hydrated `taro-view-core` custom element, and the component's compiled Less. The example uses a fresh component and an effect that schedules each visibility change after mount. It records computed display, bounding height and callbacks. The browser tests target H5 only. The reporter used a WeChat mini program, which needs a separate device check.

## One Chrome run

| Toggle after mount | Original | Patched |
| --- | --- | --- |
| Hide at 180 ms | AfterLeave at 334 ms, still visible | AfterLeave at 717 ms, hidden |
| Hide at 290 ms | AfterLeave at 318 ms, still visible | AfterLeave at 827 ms, hidden |
| Hide at 300 ms | AfterLeave at 312 and 829 ms | AfterLeave once at 837 ms |
| Hide at 450 ms | Normal | Normal |
| Hide at 120 ms, reopen at 300 ms | AfterEnter at 319 and 636 ms | AfterEnter once at 625 ms |

Timings vary by browser and frame scheduling. [Raw observations](h5.txt) include the events for all ten runs. A shorter callback interval than the configured leave duration points to a previous phase finishing the new one.

The same example about a second after opening with the 180 ms delay is shown below. The extra loading row covers the order list in the original.

| Original | Patched |
| --- | --- |
| ![The loading row obscures the order list](orig-leave.png) | ![Only the order list remains](modified-leave.png) |

The replay files live only on the verification branch. The upstream change is confined to the shared transition hook.
