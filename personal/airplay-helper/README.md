# AirPlay Spotify helper

Plays Spotify from this Mac on several AirPlay speakers in sync, through [OwnTone](https://owntone.github.io/owntone-server/).

- Captures Spotify only, with a Core Audio process tap. Other apps are never captured, and nothing is recorded to disk.
- Captures only while a speaker is on in OwnTone. With every speaker off, or OwnTone stopped, Spotify plays on the Mac as usual.
- Can also play on this Mac, delayed to match the speakers. The Mac's own volume and mute work as usual.
- Sends the song, artist and cover to TVs and receivers that show them (`nowplaying.swift`). Spotify announces the song on this Mac, and the cover comes from Spotify's public page for it.

**Needs:** macOS 26, the Xcode Command Line Tools (not the full Xcode), and OwnTone 29.1 or newer in `~/owntone_data` (or set `OWNTONE_DIR`).

The [full documentation](../airplay/README.md) covers the whole system, including how to build OwnTone.

## Install

Run `bash install.sh`. It builds the helper, tests it, and starts it and OwnTone at login. The first time a speaker is on, macOS asks to let the helper record system audio.

`bash uninstall.sh` removes the helper and the login items. It keeps OwnTone.

## Before you play anything

Receivers can jump to full volume over AirPlay. Set a low `max_volume` for each speaker in `owntone.conf`. Don't give a speaker a `nickname` there: OwnTone 29.4 then ignores its `max_volume`.

## Control

`http://127.0.0.1:8378/v1/state`, with `Authorization: Bearer <key>`. The key is in `~/Library/Application Support/AirPlaySpotifyHelper/key`.

- `GET` returns `mac`, `trimMs`, `delayMs`, `speakersOn`, `capturing`, `playing` and `error`, plus the signal's `peakDb` and `averageDb`, and `lagMs`: how far OwnTone has fallen behind its own clock.
- `POST {"mac": true, "trimMs": 0}` turns this Mac's playback on and moves it later (or, if negative, earlier) in milliseconds.

It listens on this Mac only, and every request needs the key.

## Good to know

- The cover shows from the first song change, play or pause after login.
- Play, pause and skip reach the speakers about 2 seconds late. OwnTone needs that time to keep them in sync.
- Keep Spotify's own volume at 100% and set the loudness per speaker. Its slider weakens the signal for every speaker.
- Set levels with OwnTone's faders. Some speakers apply OwnTone's level on top of their own volume, so their knob can't get past it.
- On a Mac, OwnTone 29.4 doesn't notice missed timer ticks, so `lagMs` grows. The helper starts a fresh stream before that causes dropouts, between songs if it can.
- After a rebuild, macOS asks for the audio permission again. Until you choose **Allow**, Spotify plays on the Mac.
- Apps that route this Mac's sound, such as Elgato Wave Link, can keep playing Spotify on the Mac. Quit them while the speakers are on.
- Each speaker's own volume control works too, but turning the speaker off and on goes back to its fader in OwnTone.

`bash build.sh /tmp/helper && /tmp/helper --self-test` checks the timing and resampling without making a sound.
