# TARX Desktop 1.1.x bundle scope

Status: proposed for 1.1.14. Mac signing is currently blocked by two same-name Developer ID certificates.

## Decision

The desktop app is a **signed shell**, not a second copy of the web app.

1.1.14 loads the live `https://tarx.com/agent` surface. It does not bundle a Next frontend snapshot, a model, or the Supercomputer. That keeps web fixes deployable without an app release and keeps model weights out of the DMG.

## Bundle

Include:

- Electron runtime and `Electron Framework`
- `electron/main.js` and `electron/preload.js`
- `resources/local-operator-packs.json`
- icons, DMG background, entitlements
- updater code and `package.json`
- runtime npm dependencies needed by the desktop host

Exclude:

- Next frontend snapshots and `.next/`
- GGUF, GGML, ONNX, safetensors, PyTorch, TensorFlow weights
- llama.cpp, inference engines, model caches
- Supercomputer binaries
- `~/.tarx/tarx.db`, user files, diagnostics, voice/vision captures
- secrets, certificates, API keys, `.env*`, source maps, tests, coverage
- any yanked `computer-1.0.0-beta.2` or blocked `computer-1.0.0-beta.3`

## Runtime model policy

- Default: remote `tarx.com/agent` and Supercomputer route.
- No larger local model is included.
- A local 8B is a **separate installed asset**, not part of the DMG. Lazy loading, if added, must fetch a separately signed/pinned asset and never silently bundle it.

## Update path

- Web-only changes ship by deploying `tarx-agent-ux`; the shell does not need a release.
- Shell-only changes ship as a signed, notarized, stapled arm64 DMG plus ZIP.
- Use `electron-updater` with a stable generic feed. Draft GitHub releases are staging only; never point users at a draft.
- Promote only after `codesign`, `spctl`, `stapler`, launch, and QA pass.
- `tarx.com/api/download/electron` currently returns **409**, and `/latest-mac.yml` returns **404**. The update path is not proven until that feed serves `latest-mac.yml` / `arm64.json` with the stapled artifact's SHA256.
- Current app 0.1.8 uses a bundled frontend snapshot and a GitHub `pilot/arm64.json` feed. Do not treat it as the 1.1.x release train.

## Release gate

1. One non-ambiguous Developer ID Application certificate.
2. Build 1.1.14 arm64 DMG + ZIP.
3. Sign, notarize, staple, verify.
4. Launch once, confirm `tarx.com/agent` loads and `/computer` fallback is not a 404.
5. SHA256 recorded after staple.
6. Draft release staged, then John promotes; never Latest automatically.
