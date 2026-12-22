# Sentinel

**A multi-target tracker that runs entirely in the browser, on a simulated radar feed or your webcam.**

![Sentinel tracking simulated contacts, with IDs, trails and a threat score for each](docs/screenshot.png)

I built this the day after [AeroTrack](https://github.com/jbethell10/AeroTrack), my Python tracker for drone video.
It carries the same idea into plain JavaScript, with no build step.

## What it does

- **Simulation:** generates moving contacts with noisy positions and dropped detections, so the tracker has to work to keep each ID.
- **Live camera:** detects everyday objects with the pretrained COCO-SSD model and tracks them. Video is processed on your
  device and never uploaded.
- **Threat score:** ranks each track from 0 to 100. In simulation it uses type, distance and closing speed. The weights are
  hand-picked for the demo.

## Run it

```bash
npm start        # then open http://localhost:8000
npm test         # needs Node 20+
```

There is nothing to install. `npm start` serves the folder with Python 3.

## How it works

```mermaid
flowchart LR
    A[Simulated contacts] --> C[Detections]
    B[Webcam + COCO-SSD] --> C
    C --> D[Match to tracks<br/>by box overlap]
    D --> E[Update position<br/>and velocity]
    D -- no match --> F[Coast on last velocity,<br/>then drop]
    E --> G[Score and draw]
    F --> G
```

| File | Purpose |
|---|---|
| `src/tracker.js` | Matching, velocity smoothing and track lifetimes |
| `src/simulation.js` | Contact generator |
| `src/app.js` | Interface, camera, threat score and drawing |
| `tests/` | Tracker and simulation tests |

## Limitations

- Matching is greedy and uses box overlap only. AeroTrack does this better, with a Kalman filter, optimal assignment and appearance matching.
- Contacts that cross closely can swap or lose IDs.
- The live camera loads its model from a CDN, so it needs an internet connection.
