# Verification and release notes

[Operator guide](../README.md) · [Printable check sheet](UT-Field-Verification.pdf)

## Release scope

The stable app supports manual transfer of a calibrated, conventional one-way material sound path into a homogeneous two-dimensional section. The field workflow uses a reported reading and a modeled geometric position as distinct quantities. It does not reconstruct an A-scan. A time- or distance-ordered amplitude series with scaling, calibration and acquisition context is needed to display an instrument trace.

The model covers single and double V grooves, single and double bevels, square groove, T-groove, T-fillet, corner fillet and an axial shaft-to-base/flange CJP section. The selectable angle range is 1° to 85° from the normal. Offset and path are bounded at 300 inches. Tracing follows up to eight straight segments. Input limits protect calculations. They are unrelated to fabrication or acceptance tolerances.

## Reference calculation

Store distances in inches and convert at the interface using exactly 25.4 mm per inch. For plate thickness **T**, angle **θ** from the normal, material path **S**, index offset **O** and beam direction **d** (+1 to the right or −1 to the left), the flat parallel-face reference uses the following relations.

| Quantity | Calculation |
| --- | --- |
| Projection from the beam index | P = S sin θ |
| Signed transverse coordinate | X = d (P − O) |
| Unfolded depth | U = S cos θ |
| Folded depth from the entry plane | T − abs((U mod 2T) − T) |
| Arriving leg | max(1, ceil(U / T)), with a numerical roundoff guard at a wall |
| One-leg path | T / cos θ |
| Half skip and full skip | T tan θ and 2T tan θ |

Positive X on the shaft enters the base or flange. Rotating the screen changes no stored coordinate. Positive depth points into the part. A modeled point in a raised feature can be above the entry plane. An exact wall intersection belongs to the arriving leg. A zero path represents the beam index and cannot be logged.

For an independent check, use a 20 mm plate with a 60° angle, 40 mm index offset, beam to the right and a minimum of two segments. These are calculated software examples only.

| Path in mm | Projection in mm | X in mm | Depth in mm | Leg |
| ---: | ---: | ---: | ---: | ---: |
| 20 | 17.32 | −22.68 | 10.00 | 1 |
| 40 | 34.64 | −5.36 | 20.00 | 1 |
| 50 | 43.30 | +3.30 | 15.00 | 2 |
| 80 | 69.28 | +29.28 | 0.00 | 2 |

### Interpreting a joint trace

The joint model intersects a center ray with the cross-section polygons. In the homogeneous approximation it transmits across modeled fused interfaces. At a reflective face with unit normal **n**, the outgoing direction **v** changes to **v − 2(v · n)n**. A corner without a unique face stops the ray. A drawing limit never creates a physical reflection. An inaccessible origin or a path past the trace limit does not produce a substitute joint location.

The following assumptions materially affect interpretation.

- Caps, bevels, tacks and backing are idealized sections. Confirm the actual profile, tack location and bonding. The simplified T joint treats the central upright contact as unfused. Two unequal plate thicknesses share the scan plane. Backing and tacks are omitted where there is no common back surface.
- The shaft comparison presents the original wall and a hypothetical parallel plate of wall plus backing thickness. A comparison cannot prove traversal, coupling or a return echo. Never change an instrument calibration to force agreement with the drawing.
- No circumferential correction, skew, mode conversion, wedge propagation, anisotropy, attenuation, signal simulation or quantitative beam coverage is modeled. Optional reference spread and near field use a 2.25 MHz, 5/8 inch square element and a steel velocity of 0.128 in/µs. These are estimates. Verify actual probe behavior independently.
- Signed X and the along-weld station are independent. The station map never interpolates an inspection surface or invents endpoints from measured length. Exact matching face and datum text cannot establish that technicians used a common physical reference.

## Software checks

Use a current Node.js 24 runtime for the tests. No package installation is required for the numerical, storage format or asset checks.

```sh
node --test tests/*.test.cjs
node tools/version.cjs
```

The test suite covers analytic and independently walked paths, mirrored coordinates, exact walls, thin shafts and thick flanges, corners, unequal plates, inaccessible offsets and backing contacts. It also covers schema validation, migration, setup transfer, duplicate IDs, formula-safe CSV cells, backup limits, station grouping, projection and asset completeness.

For the browser suite, install Playwright as a development tool in a disposable environment. The release checks used Playwright 1.62.1. Provide the browser engines you want to test, then run one command per engine. Chrome and Edge use their installed browser channels.

```sh
node tests/browser.cjs chrome
node tests/browser.cjs msedge
node tests/browser.cjs firefox
node tests/browser.cjs webkit
```

The harness creates a loopback server and disposable profiles. It checks edit rollback, units, setup lock, file transfer, exported PNG and SVG, printed content, backup/restore in a second profile, duplicate handling, simultaneous tabs, a deliberately damaged synthetic log and disconnected reload. Chromium also exercises touch events. The environment variable `UT_SITE` can point to an assembled static site directory. There is no need to point the harness at a live profile.

After editing runtime files, regenerate the worker revision with `node tools/version.cjs --write`. Include any new assets in `sw.js` and ensure Pages copies them. The deployment assembles the stable site and a separate experimental site. Keep the worker isolation markers covered by the release tests. A new worker waits for existing tabs to close.

## Records and compatibility

- The working setup and named snapshots use the legacy browser keys `ut-current-v1` and `ut-presets-v1`. The UI pauses automatic saving if another tab changes the stored draft. Use one editing tab for shared drafts and presets. The editing lock is local to a tab.
- The log uses serialized IndexedDB transactions. A stored observation includes a UUID, UTC timestamp, settings, operator-entered fields and saved calculations. Job, weld and indication IDs form a second unique key. An identical restore is idempotent. A conflict cancels the batch.
- Log capacity is 1,000 records. Limits are 16 KiB per record and 16 MiB per JSON backup. A setup transfer file has a separate 16 KiB limit. Numeric display precision is 0.001 in or 0.01 mm for standard readouts. The model uses the unrounded stored quantities.
- Backup version 1 validates fields and recalculates results. The accepted cross-engine numerical difference is at most 10⁻⁸ inch for calculated distances. Discrete legs, segments, labels and warnings must match. This is a software compatibility check, never an inspection tolerance. Changes to the geometry, result labels, warning text or schema require compatibility fixtures and an explicit migration plan.
- If the log cannot be validated, normal capture and restore stop. A recovery export can preserve readable raw records with an issue list for technical review. Unverified recovery files are intentionally incompatible with normal restore. They cannot recover erased data or bypass a browser storage restriction.
- Neither local storage nor a JSON file authenticates the author. Maintain access controls, backups, corrections, approvals and retention outside this app. Do not use a shared public web origin for sensitive inspection records.

## Physical release check

1. Identify the approved procedure and revision, persons performing and reviewing the check, equipment, probe/wedge, reference, material, environment and required tolerances. Record the actual browser/device and software revision.
2. Use the appropriate reference and procedure to verify calibration, beam index, refracted angle and distance convention. Check that the chosen gate, pick and amplitude basis match the source.
3. Compare known positions in the intended scan directions and legs. Include representative near-boundary positions, raised geometry, unequal thicknesses and backing/tack cases where relevant. Verify the datum and scan face independently.
4. Check the displayed point, reported-versus-calculated values, exported report, signed station and saved setup against the original. Resolve and document unexplained differences before relying on the output.
5. Test the intended device in the actual lighting and with the required gloves. Check a disconnected restart and a restore on an independent profile. Confirm how original evidence will be retained.
6. Record the responsible reviewer’s disposition according to the shop’s quality process. Software regression results do not replace this field evaluation.

## Technical sources

- [Evident EPOCH 650 manual, Rev. G, table 11 and `9.8](https://adobeassets.evidentscientific.com/content/dam/tnm/epoch650/manuals/DMTA-10055-01EN_rG--EPOCH_650--User.pdf#page=104) describes gate readouts and calibration.
- [Evident angle-beam setup](https://ims.evidentscientific.com/en/learn/ndt-tutorials/flaw-detection/angle-beam-setup-procedure) and [calibration concepts](https://ims.evidentscientific.com/en/learn/ndt-tutorials/flaw-detection/calibration-concepts) distinguish reference checks from instrument certification.
- [Sonatest WAVE butt weld scan plans](https://sonatest.com/resources/application-notes/ultrasonic-butt-weld-inspection-wave) discuss boundary conditions. [WAVE true-depth conventions](https://sonatest.com/blog/effective-weld-testing-pipeline-integrity) describe signed depth.
- [FHWA manual UT results, table 3](https://www.fhwa.dot.gov/publications/research/infrastructure/structures/04124/05.cfm) distinguish lateral position, depth, length and distance along the weld.
- [Evident curved surface correction](https://ims.evidentscientific.com/en/learn/white-papers/theory-and-use-csc) describes restrictions on applying planar geometry.
- [Evident flaw detection glossary](https://ims.evidentscientific.com/en/learn/ndt-tutorials/flaw-detection/glossary) and [Sonatest waveform transfer](https://sonatest.com/blog/wave-and-mqtt-new-wedding) provide context for measured waveform data.
