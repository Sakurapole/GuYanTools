# Screenshot Capture Baseline

Date: 2026-12-03
Branch: `codex/0.1.x-dev`
Electron: `37.2.1`
Display observed in logs: `2752 x 1152 DIP`, `scaleFactor=1.25`, captured image `3440 x 1440`

## Measurement method

- GuYanTools was restarted through the project terminal with CDP enabled at `127.0.0.1:9227`.
- The screenshot launcher was triggered through the main renderer CDP target.
- The screenshot renderer target was observed through CDP.
- Main-process timing came from `[screenshot] capture overlay shown`.
- This is a baseline sample, not a statistically stable benchmark: two meaningful open events were captured.

## Results

| Measurement | Observed value | Evidence / scope |
|---|---:|---|
| First measured click to screenshot renderer overlay present | 1069 ms | CDP wall-clock, first open after restart |
| Main-process click-to-`win.show` path | 1058 ms | log: `prewarmed: true` |
| Second meaningful open after restart | 604 ms | log: `prewarmed: true` |
| Repeated click while overlay was already visible | 4 ms | not a valid close/reopen sample; recorded only as a lower bound |
| Main renderer JS heap | 27.9 MB | CDP `Runtime.getHeapUsage.usedSize` |
| Screenshot renderer JS heap | 6.1 MB | CDP `Runtime.getHeapUsage.usedSize` |
| Main renderer DOM nodes | 10,273 | CDP `Memory.getDOMCounters` |
| Screenshot renderer DOM nodes | 98 | CDP `Memory.getDOMCounters` |
| Full-screen source thumbnail | 3440 x 1440 | application log |
| Screen capture error | WGC `Failed to start capture: -2147024809` | Chromium desktop capture log |

## Current hot path

```text
main renderer click
  -> screenshot:start-capture
  -> ensureScreenshotWindow()
  -> prewarmed Electron screenshot BrowserWindow may still be loading
  -> desktopCapturer.getSources({ types: ['screen'], thumbnailSize: 3440x1440 })
  -> screenshot window show
  -> screenshot renderer starts approximate window detection
```

The current code already starts screen preload without awaiting it, but the first `showScreenshotWindow` call still awaits the screenshot BrowserWindow readiness. The WGC error is emitted by Chromium desktop capture while the overlay open path is active. Region cropping itself is not part of the measured open delay.

## Baseline limitations

- The process was not instrumented with a complete T0-T8 timeline before this sample; only main-process elapsed time and CDP visibility were measured.
- The sample does not provide p50/p95. It must not be presented as a stable distribution.
- No user pointer selection was included in the open-latency measurement.