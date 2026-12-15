# Test plan

Tests are written before the code of each phase and must pass before the phase's pull request is opened.
`npm test` runs everything. Tests marked **HW** need the real tablet and cannot be automated here.

## Phase 0: ground truth (ink codec + measurement)
| ID | Test |
|---|---|
| P0-1 | Encode then decode a page returns the same strokes within the quantization tolerance |
| P0-2 | Simplification never moves a point more than the tolerance and keeps first and last points |
| P0-3 | A page with no strokes encodes to `null` (blank pages are not saved) |
| P0-4 | A synthetic dense page (about 1000 strokes of about 60 points) encodes to 150 KB or less |
| P0-5 | Decoding corrupted bytes throws a clear error and never returns partial data |
| P0-6 | **HW** Pen latency on the tablet (measured by the harness page) feels instant |
| P0-7 | **HW** Tablet RAM and free storage recorded in `docs/DEVICE.md` |

## Phase 1: foundation (data model + storage)
| ID | Test |
|---|---|
| P1-1 | Create, read, update, delete a topic in the client store |
| P1-2 | Data survives closing and reopening the store |
| P1-3 | 400 ink pages save and reload in under 2 seconds |
| P1-4 | Server store assigns increasing `seq` to every change |
| P1-5 | Server `seq` survives closing and reopening the database |

## Phase 2: ink
| ID | Test |
|---|---|
| P2-1 | Undo and redo restore stroke lists exactly |
| P2-2 | Erase marks a stroke deleted and the page encodes without it |
| P2-3 | Saving a page with only erased strokes counts as blank and is not saved |
| P2-4 | Viewport culling returns only strokes that intersect the viewport |
| P2-5 | **HW** 10 minutes of continuous writing shows no lag spikes |

## Phase 3: typed part
| ID | Test |
|---|---|
| P3-1 | Each topic gets exactly one laptop block and one tablet block |
| P3-2 | Client store rejects a write to a block owned by the other device |
| P3-3 | Server rejects a write to a block owned by the other device (by token role) |
| P3-4 | Editing the laptop block offline on the laptop and the tablet block on the tablet never conflicts |

## Phase 4: attachments
| ID | Test |
|---|---|
| P4-1 | Content hash is stable and identical files get identical hashes |
| P4-2 | Image resize math keeps aspect ratio and caps the long edge at 1600 px |
| P4-3 | Page cache keeps at most N rendered PDF pages and evicts least recently used |
| P4-4 | Overlay coordinates map to the same place at any zoom (round trip) |
| P4-5 | **HW** 10 PDFs of 10 to 15 slides scroll with memory under budget |

## Phase 5: sync
| ID | Test |
|---|---|
| P5-1 | Request without a valid token is rejected |
| P5-2 | Push then pull moves ink, text and attachments between two clients |
| P5-3 | Client pulls only changes after its saved cursor |
| P5-4 | Push order is ink, text, small files, large files |
| P5-5 | Interrupted attachment upload resumes from the server's offset |
| P5-6 | Cursor is saved only after a batch succeeds; a failed batch repeats safely |
| P5-7 | Unreachable server stops quietly and keeps the queue |
| P5-8 | Same attachment uploaded twice is stored once |

## Phase 6: laptop view
| ID | Test |
|---|---|
| P6-1 | Topic list loads without decoding any ink page |
| P6-2 | Read-only ink view renders strokes from a decoded page |
| P6-3 | Layout setting (side by side or tabs) persists |
| P6-4 | The server serves the built web app without a token, with correct content types |
| P6-5 | The static file route cannot read files outside the web folder |
| P6-6 | API routes still need a token; without a web folder nothing is served |
| P6-7 | Sync runner never overlaps and runs once more if asked while busy |

## Phase 7: APK and backup
| ID | Test |
|---|---|
| P7-1 | Backup then restore gives an identical database and attachment folder |
| P7-2 | After a restore, new changes continue with `seq` above the restored value |
| P7-2b | A restore gives the server a new epoch; a device that was ahead of the restored server re-sends its newer work and a fresh device receives everything |
| P7-2c | An ordinary restart keeps the epoch, and an ordinary second sync resets nothing |
| P7-3 | The Android network policy allows cleartext HTTP only to the configured laptop host(s) and rejects malformed hosts |
| P7-4 | Debug APK builds |
| P7-5 | **HW** APK installs and runs on the tablet |

## Phase 8: soak support
| ID | Test |
|---|---|
| P8-1 | Storage stats report page count, attachment bytes and sync history correctly |
| P8-2 | Sync log keeps only the most recent entries |
| P8-4 | The Stats report is plain text with sizes, projections and sync health |
| P8-3 | **HW** Two weeks of real use; real numbers replace the estimates |
