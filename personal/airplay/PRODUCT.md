# Turn it into a product

It works in one home, set up by hand. This is what stands between that and something other people can install.

## Decide first

These can change the design, so settle them before building more.

1. **Spotify's terms.** It captures the Spotify app's sound and sends it to several speakers, and uses Spotify's song announcements and covers. Have a lawyer read Spotify's current terms and brand rules. Capturing any app the user chooses would avoid depending on one company.
2. **AirPlay.** OwnTone's AirPlay 2 sender is not Apple's, and a device update can break it. "AirPlay" is Apple's trademark. Check how the name may be used.
3. **Licenses.** OwnTone is GPL-2.0-or-later. Shipping it, or a changed copy, brings duties such as offering the source. The helper and panel are MIT and talk to it as separate programs, but confirm that this holds for a bundle. Check OwnTone's own dependencies too, FFmpeg above all.
4. **Who installs it.** The panel can go through Dashledge's Plugin Directory. A Mac app with OwnTone inside can't, so it needs its own download, signing and updates.

**Recommendation:** ship one signed Mac app that contains the helper, the cover program and OwnTone, and publish the panel as a separate Dashledge plugin that talks to it.

## Must have

| # | Work | Why |
|---|---|---|
| 1 | A signed and notarized Mac app with everything inside, including OwnTone and its libraries | Setup takes an hour in Terminal, and Homebrew upgrades can break OwnTone. A stable signature should also stop macOS asking for permissions again after each update |
| 2 | Safe levels on first run: find the speakers, set a low limit for each, then raise it by ear | Today a person has to write `max_volume` by hand before any sound |
| 3 | Pairing on one connection, inside OwnTone | One TV can't be paired from the panel. [`tvpair.c`](owntone/tvpair.c) shows the order that works: ask for the code, send the first pairing step, then wait for the user and send the rest on the same connection |
| 4 | Offer the timer fix and the pairing change to the OwnTone project | Otherwise every OwnTone update has to be patched |
| 5 | Connect the panel without copying a key | It is the step that went wrong for the first user. The panel's setup text also says `install.sh` copies the key, but it only shows where the key is |
| 6 | A way to see and fix missing permissions | Without them the panel only says that a speaker did not turn on |
| 7 | Generic names: bundle IDs, login items, plugin ID | They contain `robfrasca`. The Plugin Directory requires `plugin.<GitHub login>.<name>`. A new ID starts with empty storage, so move limits and groups across |
| 8 | Tests on more Macs, speakers, TVs and networks, including sleep, wake and a full day | See [what has been tested](README.md#what-has-been-tested) |

## Should have

- **Timing without ears:** play a click on each speaker, listen with the Mac's microphone, and set the correction.
- **Restart from the panel** when OwnTone or the helper stops, with a plain reason.
- **Covers right after login.** Today the first one waits for a song change, play or pause.
- **Any app as the source,** chosen by the user.
- **Automatic updates** for the Mac app, signed.
- **Continuous integration:** the project's workflow doesn't run the tests in `personal/`.
- **The FRASCA design:** decide whether the product keeps it. Its type faces have their own licenses in `view/fonts`, and the Phi Aperture mark is not covered by the MIT license.
- **Plugin Directory details:** its own public repository, `homepage`, `minAppVersion`, and the category `Music & media` instead of `Media`.

## Limits that stay

- Play, pause and skip reach the speakers 2 to 3 seconds late. AirPlay needs that buffer to stay in sync.
- It isn't for video. The picture would be ahead of the sound.
- The Mac has to be on, and running Spotify.
- macOS 26 or newer. Older versions would need a different way to capture sound.

## A sensible order

1. Settle the four decisions above.
2. Send both OwnTone changes upstream. They help whatever happens next.
3. Put OwnTone inside a signed app with first-run setup, safe levels and permission checks.
4. Try it in three to five homes with different speakers and TVs.
5. Move the panel to its own repository under its final ID, and submit it to the Plugin Directory.
