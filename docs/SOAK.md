# Two-week soak test

Goal: replace the planning estimates with real numbers. Use the app for your real notes for two weeks.

## Setup (once)
1. Fill in `docs/DEVICE.md` from the tablet harness first. Fix anything it flags.
2. Install the APK built for the laptop's real address, pair both devices, run `npm run backup` once to prove it works.
3. Put `npm run backup -- <disk>/notes` in a nightly cron job.

## Each day
Just use it. Note anything that felt wrong: pen lag, a page that did not load, text that went missing, a sync that never finished.

## At day 3, day 7 and day 14
Tap **Stats** on the tablet and on the laptop, tap **Copy**, and save the text below with the date.

## What to check in the numbers
| Question | Where | Plan said |
|---|---|---|
| Average ink page size | Ink pages: average | 50 to 150 KB |
| Largest ink page | Ink pages: largest | under 150 KB |
| Growth per year | "about ... per year" | about 2.7 GB (high case) |
| Does sync keep up | Syncs: ok rate, longest gap | gap under a day |
| Anything stuck | Not yet synced | all zero after a sync |
| Browser storage | Browser storage line | well under quota |

## Done when
- Nothing was lost, and every "Not yet synced" count returned to zero after syncing.
- The numbers above are in the plan's range, or the plan is updated with the real ones.
- A restore from backup was tried once and worked (`npm run restore`).
