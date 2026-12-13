# UT Visualizer — Experimental v1 / long-seam lab

This branch adds an independent, mobile-oriented lab to the existing v1.4 visualizer.
The original ray tracer and original joint controls remain in index.html. The lab
calls the existing trace and pointAt functions through the existing utTest interface
and restores the original scan direction after each calculation.

## Using the lab

1. Publish the experimental branch with the main branch's Pages deployment workflow.
2. Open /ut-visualizer/experimental/ in Safari or Chrome.
3. Choose wall thickness and Load illustrative preset, or open Photo capture / upload / AI reconstruction.
4. Photograph a straight-on shaft end cross-section showing both boundaries, with a ruler in the same plane.
5. Set a known ruler distance and tap the two ruler marks. Trace exterior and interior
   left to right, with two or more points on both planar faces. Alternatively, tap metal
   with AI segment enabled and review the proposed mask. The mask outline extraction
   assumes a left-to-right, approximately horizontal profile.
6. Apply reviewed geometry. Enter calibrated angle (68–72 degrees), scan side, beam-index
   distance relative to the virtual seam center, and sound path in inches.
7. Run elastic waves; inspect the computed wavefield frames and receiver velocity.
8. Export geometry and setup JSON if desired. Photo pixels are not uploaded or stored in GitHub.

## Components

- js/lab-core.js: contour validation, face fitting, coordinate transforms, example geometry
  and adapter to the original ray engine.
- js/lab.js: mobile interface, camera/file import, ruler scaling, manual tracing and optional
  AI-assisted outline, plotting, wave playback, JSON export.
- js/vision-worker.js: optional pretrained Xenova/slimsam-77-uniform via Transformers.js
  3.7.3, WASM/q8. Downloads from jsDelivr and Hugging Face at runtime. The model is
  Apache-2.0; Transformers.js is Apache-2.0. No custom model training. Offline AI depends
  on browser caching; the model/runtime are not bundled. Browser compatibility and
  inference accuracy remain unverified.
- js/wave-worker.js: independent educational 2D isotropic P-SV velocity/stress
  finite-difference solver, homogeneous steel, approximate traction-free stair-step
  surfaces, ideal phased aperture. The previously researched OpenUSCT/SimSonic2D
  solvers are not integrated in this version; this small JS solver is a prototype
  for evaluating the shared geometry and mobile workflow.
- tests/lab.test.cjs: dependency-free numerical regression checks; run with Node.

## Field reference LS-003

- Nominal wall: 0.250 in; field-reported penetration: 50%.
- Nominal unpenetrated height: 0.125 in, assuming percentage refers to wall thickness.
- Before repair: sound path 1.109 in, displayed depth 0.112 in, displayed leg 2.
- After repair: geometry reflection at 1.658 in.
- Physical reflector toggle: before repair inserts a centered, root-connected open
  notch in the illustrative 1/4-in profile; after repair restores the original solid.
  The notch is 0.125 in deep along the corner bisector, with an assumed 0.027-in
  opening so the coarse wave grid can represent it. The true opening, orientation,
  root surface and location are not verified. Both engines consume the same polygon:
  specular rays intersect the notch faces; the wave solver removes solid cells.
- The highlighted modeled ray hit is independent of the measured 1.109-in plot.
  Default duration is 32 us to allow more time for possible pulse-echo returns.
  Compare identical probe settings with the defect on/off. Receiver traces are
  individually normalized for display; visual amplitude comparisons are not calibrated.
- Automated regression tests sweep offsets to demonstrate hit and miss cases and
  verify that changing the solid geometry changes computed receiver samples.
  This is a numerical interaction test, not agreement with a measured A-scan.
- Photo-derived geometry does not yet support physical LOP placement; use the preset.

## Limitations

The 150-degree illustrative corner, cap and root dimensions are assumed; they
are NOT measured manufacturing averages. Photos cannot reveal hidden internal
fusion boundaries, actual bevel geometry or lack of penetration after welding.
Single-view ruler scaling does not rectify perspective, lens distortion, or 3D
geometry. Use perpendicular photos and independent gauge measurements.

Ray tracing shows idealized specular paths, not proven pulse-echo returns.
Wave simulations use a coarse grid and ideal source/receiver; amplitudes,
mode conversion accuracy, wedge transmission, finite aperture, near-field,
and realistic A-scan correspondence have not been validated. No 3D skew,
flaw sizing or code acceptance decisions are supported by this lab.

The simulated receiver plot includes the source pulse and is normalized velocity,
not a Sonatest A-scan. The two grid choices and resource caps are experimental.
The actual phone timing, thermal load, memory and offline operation need testing.
Use this tool for research/training only.

## References

- https://huggingface.co/Xenova/slimsam-77-uniform
- https://huggingface.co/docs/transformers.js/
- https://github.com/Jerome-Graves/openUSCT (future integration candidate)
- https://www.simsonic.fr/ (future independent validation candidate)
