# AirPlay Speakers for Dashledge

Play this Mac's Spotify on several AirPlay speakers in sync, with a fader and a switch for each.

The [full documentation](../airplay/README.md) covers the whole system, setup from nothing and repairs.

- **Faders:** drag to change a speaker's volume, or tap to set a level. The bottom is silent, but the speaker stays connected. An off speaker's fader shows the level it will start at.
- **Master:** the bar at the top moves every speaker that is on and keeps their balance. It stops where the first speaker reaches its limit.
- **Groups:** **Save group** keeps the speakers that are on, their levels, and whether this Mac plays. Tapping a group turns those speakers on and every other speaker off.
- **This Mac:** switches Spotify on this Mac's own output. Its volume and mute stay on the Mac.
- **Set up:** a volume limit and your own name for each speaker, and changes to groups.
- **Timing:** in **Set up**, corrects a speaker or TV that sounds later or earlier than the others, by ear.
- **One at a time:** speakers marked this way in **Set up** never play together when you use this panel, such as a TV and the soundbar connected to it.
- **Settings:** hide any speaker, vertical or horizontal faders, theme, glow and corners. **All off** also turns off hidden speakers.

## Install

1. Install OwnTone and the [AirPlay helper](../airplay-helper), and start both.
2. In Dashledge, open Settings, then Studio, then **Load unpacked package**. Choose this folder.
3. Add an **OwnTone** connection: `http://localhost:3689/`.
4. Add a **This Mac** connection: `http://127.0.0.1:8378/` and the helper key. The speakers work without it.
5. Add **AirPlay Speakers** to a page.

## Good to know

- **Limits** hold for faders, the master and groups. A level changed elsewhere is brought back within a few seconds. The panel never raises a limit by itself. OwnTone's own `max_volume` applies on top, so 100% here is that maximum.
- **Names, limits and groups** stay in this plugin's Dashledge data on your computer and are shared by every page that shows the panel. Renaming a speaker here does not rename it in OwnTone.
- **Pairing codes:** switching on a TV or speaker that wants a code makes it show one, and the panel opens a number pad for it. OwnTone remembers the pairing, so each one asks once. The panel keeps no codes. If a TV refuses every code, use the [pairing tool](../airplay/SETUP.md#pair-a-tv-that-refuses-its-code).

## Tests

`node --test personal/airplay-speakers/tests/connector.test.js`

The interface uses the FRASCA type faces: STIX General and DejaVu Sans, under the licenses in `view/fonts`. The Phi Aperture on the loading screen is Rob Frasca's mark. The MIT license here does not cover it.
