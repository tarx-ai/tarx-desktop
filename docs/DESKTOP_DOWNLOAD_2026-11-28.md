# DESKTOP-DOWNLOAD-2026-11-28 — T-Ops receipt (draft)

**Status:** DRAFT PR only. No merge. No production alias. Live https://tarx.com/download stays dark until John approves the publish.

## Pins verified 2026-11-28 (this run)

| Pin | Observed |
|---|---|
| Live `/download` | "The Mac app is not available yet." No download link. |
| `tarx.com/llms.txt` | "Public desktop downloads are not live." |
| `docs.tarx.com/llms.txt` | "TARX is not a public download." |
| GitHub Latest | TARX Pilot 0.1.1, tag `pilot`, published 2026-11-13T00:19:14Z. DMG sha256 `0ae271095043c8765bc5f8728321f48c56ae5a7d0cb5c95b90c76669df172a3c`. Downloads still 0. Not recommended. |
| 1.1.13 DMG | sha256 `ad5dbc181dcc3a828faa0d8dcf14be726e91346b869623fd46698df28908b9a2` (GitHub asset digest). Computer entry 404s. |
| `computer-1.0.0-beta.2` | Release title YANKED. Not linked. |
| `computer-1.0.0-beta.3` | "Unproven Candidate". Not linked. |
| `https://tarx.com/computer` | HTTP 404 |
| `https://app.tarx.com/computer` | HTTP 307 → `https://tarx.com/computer` → 404 |
| `https://tarx.com/agent` | HTTP 200, `x-matched-path: /agent` |
| `https://tarx.com/` | HTTP 200, `x-matched-path: /agent` |
| `https://tarx.com/api/version` | HTTP 404 (do not use as liveness) |

## Recommended artifact

| Field | Value |
|---|---|
| Product | TARX Desktop (Computer-canonical shell) |
| Version | 1.1.14 |
| File | `TARX-1.1.14-arm64.dmg` |
| SHA-256 | `PENDING_MAC_STAPLE` |
| Intended GitHub URL | https://github.com/tarx-ai/tarx-desktop/releases/download/v1.1.14/TARX-1.1.14-arm64.dmg |
| Entry | Prefer `https://tarx.com/computer`; live fallback `https://tarx.com/agent` |
| Signing | Developer ID Application: John Wantz (JH4243GARF) — **Mac only** |

## Proven vs unproven

**Proven on this Linux packet lane**

- Live download page still dark
- Computer URLs 404; `/` and `/agent` 200
- Source change: boot no longer treats `/api/version` 404 as up
- Source change: `/computer` 404 → `/agent` 200
- Yanked beta.2 / blocked beta.3 / Pilot 0.1.1 are not recommended here

**Unproven until Mac steps (DeepSeek on John's M1)**

- Developer ID signature of the 1.1.14 app
- Apple notarization + staple
- Real SHA-256 of the stapled DMG
- `spctl --assess` `accepted` / `source=Notarized Developer ID`
- Launch of the notarized app on arm64 showing the Computer/agent surface
- GitHub draft release asset upload
- Vercel preview of marketing-funnel `/download` after that SHA is pasted
