# UT Simulator

Plot a conventional angle-beam ultrasonic reading on a weld cross-section. Compare an ideal flat-plate calculation with a modeled ray through the joint, then log the observation with its source and station.

**[Open the plotter](https://roguebyte641.github.io/ut-visualizer/)** · [Field guide and fillable verification sheet](docs/UT-Field-Verification.pdf) · [Engineering and release checks](docs/verification.md)

![UT Simulator showing a single-V weld, probe index, sound path, calculated location and scan inputs](docs/plotter.png)

## Before using real inspection data

This is a manual, two-dimensional plotting aid. A qualified reviewer must evaluate the intended technique with the shop’s approved procedure, calibrated instrument, known reflectors and actual devices. The software cannot establish whether an echo returned, identify a flaw, demonstrate coverage, size a discontinuity or decide acceptance. Keep the original instrument evidence.

Use a controlled browser profile and an approved, dedicated origin for sensitive work. The public demo shares a web origin with other pages under that host. The log is local to the browser and can be lost when the profile is cleared, storage is evicted or a device is replaced. There is no server backup, signed audit trail or access control. Keep independent backups and check that they restore.

## Plot an indication

1. Select inches or millimeters. Choose the joint and verify the scanned thickness, preparation, reinforcement and backing. The starting values are examples.
2. Enter the **verified refracted angle from the surface normal**. The arrows select the direction the beam travels. Right means an index left of the datum firing to the right.
3. Set the surface offset from the beam index point to the weld center, upright center or base/flange face. The wedge front is a different reference.
4. Copy the calibrated **one-way material sound path** for the selected echo. Keep depth, surface projection and round-trip time separate. In EPOCH 650 terminology, use the gate’s Soundpath Distance. A WAVE true-depth reading belongs in Reported depth, including its sign.
5. Check the marker, signed position, region and warnings. Open **Path analysis** for flat depth, leg, skip distances and modeled boundary events. An invalid or unreachable reading stays visible in the input without inventing a location.
6. For repeat readings, **Lock** holds the setup until you unlock or reload. Sound path and offset controls stay active. When unlocked, drag the probe with a mouse or hold it briefly before sliding on a touchscreen. Drag the background to pan. The view buttons reset framing. Use Escape or Undo edit to discard an incomplete entry.

**Quick software check.** Use a 20 mm parallel plate, 60° angle and 50 mm path. From an index 40 mm left of center firing right, the flat result is **15.00 mm deep, leg 2, 43.30 mm projected, X +3.30 mm**. Firing from the other side changes X to −3.30 mm. The field sheet has space for actual reference comparisons.

## Keep an indication log

**Log indication** saves a snapshot of the plot and entered observations. A weld/component ID and an indication ID are required. Enter the job to distinguish reused weld IDs. Job, weld and indication IDs are compared without case differences, repeated spaces or invisible formatting. Keep identifiers consistent. A suggested ID is checked again at save time.

- Record the face, along-weld station and datum with its positive direction. Negative and zero stations are supported. Enter measured length separately. Blank readings stay unknown.
- Add gate, source record, reported depth and leg, amplitude with its basis, operator, procedure revision, instrument, probe/wedge and calibration reference. A reported-minus-flat difference is for comparison only.
- Reuse common job and setup details by opting in for the current tab. Measurements and notes start blank on every new observation.
- Search, filter by job and weld, or sort by station or indication ID. The station map separates face, datum, joint, member and calculation model. Its axes have separate scales. Overlapping marks appear as squares. Select the ID to open an individual record.
- **Use setup** opens a working copy of a stored observation. A correction is a new record with its own identifier. Follow your controlled records procedure for corrections and retention.

| Output | What it contains |
| --- | --- |
| Export from the plotter | Working section as PNG, SVG or printable report |
| Image button in a saved record | Labeled PNG with the recorded observation ID and available source details |
| Print / PDF in a saved record | Section, saved settings, entered readings, calculated locations, warnings and traceability |
| CSV or print from the log | Filtered entries across all pages, in their saved units. The printout adds a map if the complete selection shares a reference group |
| Back up | All saved observations, including their setups, in a versioned JSON file |
| Saved setups → Export | One transferable setup with its planned index. Opening the file clears sound path and leaves the log alone |

CSV is for review. Import identifiers as text to preserve leading zeros. To recover records, use **Restore** in the log and select an original JSON backup. Identical records are skipped. An invalid record or a conflicting ID cancels the entire merge. A recovery file from an unreadable log is for technical review only. Keep the original profile intact.

## Offline use

Open the hosted app over HTTPS. Wait for **Offline ready** and test a disconnected reload on the intended device. The field guide also shows the offline status. When an update is waiting, back up the log and close all app tabs before reopening. Installing the web app is optional.

A portable copy can also run from `index.html` in a complete extracted folder. File-origin storage and persistence vary by browser. Back up before moving the folder. The public deployment, a local file and another device do not share a log.

## Engineering

The application has no runtime package dependencies, tracking or instrument connection. Use Node.js 24 for development checks. From the repository root, run the following commands before publication.

```sh
node tools/version.cjs --write
node --test tests/*.test.cjs
node tools/version.cjs
```

The [verification notes](docs/verification.md) cover the model, data limits, browser tests and deployment. The interactive app is distributed as static files. The stable Pages workflow also publishes the separate `experimental/v2` checkout under `experimental/`. The stable app does not import experimental models or waveforms.

Interface icons are a subset of [Lucide](https://lucide.dev/) under the [included license](assets/Lucide-LICENSE.txt).
