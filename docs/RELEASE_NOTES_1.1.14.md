# TARX Desktop 1.1.14 — Computer entry that does not 404

**Date:** 2026-11-28  
**Company:** TARXAN Inc  
**Product:** TARX · **App:** TARX Desktop  
**Channel:** Mac Beta (Apple Silicon)  
**Claim:** DESKTOP-DOWNLOAD-2026-11-28

## Why this release

1.1.13 is still the last Developer ID–signed + notarized Computer-canonical shell, but its default entry `https://app.tarx.com/computer` now 307s to `https://tarx.com/computer` and **404s**. This cut keeps Computer as the preferred entry and falls back to the live product surface (`https://tarx.com/agent`, HTTP 200) until `/computer` is published.

Pilot 0.1.1 is **not** the recommended public app (model-free Computer Use pilot, not a Computer-canonical product shell). Yanked `computer-1.0.0-beta.2` and blocked `computer-1.0.0-beta.3` are not linked.

## What's in

- Default product origin `https://tarx.com`, entry `/computer`
- Boot probes the Computer URL with redirect-follow; **404 is a miss**, not "up"
- Live fallback `https://tarx.com/agent` (same product surface as `/`)
- Local Computer ports 3050/3051 unchanged
- Does **not** claim Supercomputer by default, Windows/Linux Desktop, or compute-join

## Verify (after Mac notarize)

```bash
shasum -a 256 TARX-1.1.14-arm64.dmg
# expect: <paste SHA-256 after staple>

codesign --verify --deep --strict --verbose=2 /Applications/TARX.app
spctl --assess --type execute -v /Applications/TARX.app
# expect: accepted, source=Notarized Developer ID

xcrun stapler validate /Applications/TARX.app
# expect: The validate action worked!
```

## Not claimed

- Production voice / wake-word
- Supercomputer enabled by default
- Computer Use execution
- Windows / Linux public Desktop
- Compute-join inside this DMG (COMPUTE-JOIN-2026-11-28)
