# Device notes (fill in from the tablet)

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
