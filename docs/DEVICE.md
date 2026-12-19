# Device notes (fill in from the tablet)

**Status: not measured yet.** Pen latency is the biggest open risk in this project.

With USB debugging on, these fill the first three rows:

```bash
adb shell getprop ro.product.model
adb shell grep MemTotal /proc/meminfo
adb shell df -h /data
```

Run `npm run harness` on the laptop, then open `http://<laptop-ip>:5173/harness.html` in the tablet's browser.
Write three dense pages by hand, tap **Copy report**, and paste the result below.

| Item | Value |
|---|---|
| Tablet model | |
| RAM (GB) | |
| Free storage (GB) | |
| Stylus or finger | |
| Page size after 3 dense pages (KB, limit 150) | |
| Latency event to frame, median / p95 (ms) | |
| `desynchronized` canvas granted | |
| Pen feels instant? (yes / no) | |

## Gate for Phase 1
- Page size 150 KB or less, otherwise raise the simplification tolerance.
- Latency feels instant, otherwise move the ink view to native Kotlin before Phase 2.

## Long session (30 minutes, in the installed app)

| Check | Result |
|---|---|
| Lag after 10 dense pages (yes / no) | |
| Any crash, freeze or lost stroke | |
| Strokes intact after closing and reopening the app | |
| Wi-Fi off while writing, then on: everything synced | |
| Palm resting on screen leaves no marks | |

For two weeks of real use, follow [SOAK.md](SOAK.md).
