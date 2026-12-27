# Spotify on every speaker: how it works

One panel on the Dashledge display plays this Mac's Spotify in sync on AirPlay speakers, receivers, TVs and the Mac itself.

This folder documents the whole system. The code is in [`airplay-speakers`](../airplay-speakers) (the panel) and [`airplay-helper`](../airplay-helper) (the Mac programs).

- **[Set it up from nothing](SETUP.md)**: OwnTone, the helper, the panel, pairing and timing.
- **[Run and repair it](OPERATIONS.md)**: files, health checks, known problems and removal.
- **[Turn it into a product](PRODUCT.md)**: what is missing, in order, and the open questions.

## The parts

```
Spotify ──sound──▶ helper ──pipe "Spotify"──────────▶ OwnTone ──AirPlay──▶ speakers, receivers, TVs
   │                 │ ▲
   │                 │ └── position, speakers on (localhost:3689)
   │                 └────delayed to match──▶ this Mac's own output
   └──song change──▶ nowplaying ──pipe "Spotify.metadata"──▶ OwnTone (title, artist, album, cover)

Dashledge panel ──▶ OwnTone (localhost:3689): speakers, levels, pairing, timing
                └─▶ helper (127.0.0.1:8378, with a key): this Mac on or off
```

| Part | What it is | Source |
|---|---|---|
| Panel | A sandboxed Dashledge plugin, `plugin.robfrasca.speakers`: a connector and a view | `airplay-speakers/` |
| Helper | A Swift background app that captures Spotify and plays it on the Mac in time | `airplay-helper/main.swift`, `dsp.swift` |
| Now playing | A small Swift program that sends the song and cover | `airplay-helper/nowplaying.swift` |
| OwnTone | An open source AirPlay 2 sender, 29.4, built from source with one fix | [`owntone/`](owntone) |

All of them run on the Mac as the user. No part needs `sudo`, an account or Spotify's API.

## Decisions worth keeping

**Capture Spotify, don't use Spotify Connect.** A Core Audio process tap copies only Spotify's sound, so any song, device or guest that plays through this Mac's Spotify works. Other apps are never captured. The tap mutes Spotify's direct output while it runs, so the Mac doesn't play twice.

**Tap the output device's stereo pair, not a stereo mixdown.** The mixdown is divided by the device's channel count. On an 8-channel display it came out 18 dB too quiet.

**One clock.** OwnTone plays by the Mac's monotonic clock, but sound hardware runs on its own. `Streamer` in `dsp.swift` resamples the capture to 44.1 kHz on the monotonic clock, so the delay can't drift.

**The Mac follows OwnTone.** The helper reads OwnTone's position twice a second and plays the same sound that much later, normally 2 to 3 seconds. OwnTone's reported position can only be late, so the furthest ahead it has ever been is taken as true, and the rest is counted as lag (`Anchor`).

**Always a new stream, never a resumed one.** A resumed pipe plays about 2 seconds later than a new one, and OwnTone counts its position differently. After 8 seconds of silence the helper stops OwnTone's player, and the next sound starts from zero.

**OwnTone needs the timer fix.** On a Mac, 29.4 assumes it never misses a timer tick. It does miss some, so its buffer slowly empties until the sound drops out. [`mac-timer.patch`](owntone/mac-timer.patch) counts them. Without it, the helper starts a fresh stream once the lag passes 0.8 seconds between songs, or 1.6 at any point.

**Never louder than the fader.** Receivers can jump to full volume as they connect, and OwnTone lowers a newly added speaker to the loudest one already playing. So `turnOn` in `connector.js` sets the level, turns the speaker on, sets the level again, and brings back any jump for 6 seconds.

**Two limits.** OwnTone's `max_volume` is the hard one. The panel's limit is a percentage of it and applies to faders, the master, groups and changes made elsewhere. The panel never raises a limit by itself.

**Leave out the song's position.** Sending it would change the OwnTone position that the helper keeps the Mac in time with.

**Covers without permission prompts.** Spotify announces each change to other apps on the Mac (`com.spotify.client.PlaybackStateChanged`). The cover comes from Spotify's public oEmbed page for the song.

## Interfaces

**Helper:** `http://127.0.0.1:8378/v1/state`, with `Authorization: Bearer <key>`. `GET` reads the state and `POST {"mac": true, "trimMs": 0}` changes it. The fields are in the [helper's README](../airplay-helper/README.md#control).

**OwnTone:** the [JSON API](https://owntone.github.io/owntone-server/json-api/) on `http://localhost:3689/api/`. The panel uses:

| Request | For |
|---|---|
| `GET outputs`, `GET outputs/{id}`, `GET player`, `GET config` | State and the connection test |
| `PUT outputs/{id}` with `volume`, `selected`, `pin` or `offset_ms` | Level, on or off, pairing, timing |
| `PUT outputs/set` with `{"outputs": []}` | All off |

- An `id` is a 64-bit number sent as text. Keep it as text.
- HTTP 400 on `selected` means the speaker has no power **or** wants a code. `needs_auth_key` tells which.
- `offset_ms` is read only as a speaker connects, so the panel turns a playing speaker off and on again. Negative is earlier.

**Panel:** the connector's commands are `refresh`, `set`, `switch`, `pair`, `timing`, `master`, `off`, `mac`, `speaker`, `group`, `save` and `forget`. It keeps names, limits, one-at-a-time marks and groups in its Dashledge storage, under `speakers` and `groups`.

## Privacy and safety

- Sound goes only to the speakers and the Mac. Nothing is recorded to disk.
- The only internet requests are for covers. They tell Spotify the ID of the song it is already playing.
- OwnTone answers only this Mac (`trusted_networks`), without a password. The helper listens on this Mac only, and needs its key.
- Pairing codes are never stored. OwnTone keeps each TV's pairing key in its database, so treat that file as a secret.
- This repository is public. Never commit speaker names, network addresses, codes, keys, OwnTone's database, its log or a real `owntone.conf`.

## What has been tested

On one Mac with Apple silicon and macOS 26.3, on 27 December 2026:

- **By ear:** four speakers and receivers, three TVs from two makers, and the Mac, in sync. One TV needed a timing correction of 100 ms earlier, and one needed the [pairing tool](SETUP.md#pair-a-tv-that-refuses-its-code).
- **For over 40 minutes:** four speakers and the Mac with no restart, and 5 to 16 ms of lag.
- **Automated:** the checks in [Operations](OPERATIONS.md#checks-before-a-change).

Not tested: other Macs, Intel, a whole day of playing, sleep and wake, a weak Wi-Fi network, or a pause at party volume.
