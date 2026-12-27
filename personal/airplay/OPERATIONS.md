# Run and repair it

## Where things are

| What | Where |
|---|---|
| OwnTone's program, settings and log | `~/owntone_data/usr/sbin/owntone`, `etc/owntone.conf`, `var/log/owntone.log` |
| OwnTone's database, with pairing keys and timing | `~/owntone_data/var/cache/owntone/songs3.db` |
| Pipes | `~/owntone_data/media/Spotify` and `Spotify.metadata` |
| Helper, cover program, key, settings and logs | `~/Library/Application Support/AirPlaySpotifyHelper/` |
| Login items | `~/Library/LaunchAgents/com.robfrasca.owntone.plist`, `com.robfrasca.airplay-spotify-helper.plist`, `com.robfrasca.airplay-now-playing.plist` |
| Names, limits and groups | The plugin's storage in Dashledge |

## Is it healthy?

```sh
A="$HOME/Library/Application Support/AirPlaySpotifyHelper"
curl -s http://localhost:3689/api/outputs
curl -s -H @<(printf 'Authorization: Bearer %s' "$(cat "$A/key")") http://127.0.0.1:8378/v1/state
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3689/artwork/nowplaying
```

While music plays, expect `playing: true`, an empty `error`, a `lagMs` that stays under about 100, a `delayMs` of 2000 to 3000, and `200` for the cover.

To restart one part, turn the speakers off first:

```sh
launchctl kill SIGTERM gui/$(id -u)/com.robfrasca.owntone    # or another login item
```

## Problems and what fixed them

| What you see | Cause | Fix |
|---|---|---|
| No speaker turns on, "did not turn on" | macOS blocks OwnTone from the local network, often after a new build | System Settings > Privacy & Security > Local Network: allow OwnTone |
| Spotify plays on the Mac but not the speakers | The helper has no audio permission, often after a new build | Allow it to record system audio in Privacy & Security |
| Everything goes quiet | Spotify moved to another device | Choose this Mac in Spotify's device list |
| The Mac plays twice, out of time | An app that routes sound, such as Elgato Wave Link, plays Spotify too | Quit it while the speakers are on |
| Every speaker is too quiet | Spotify's own volume is down | Set it to 100% |
| One speaker is too quiet at 100% | Its limit in the panel, or `max_volume` | Raise its fader first, then a limit in small steps |
| A speaker ignores `max_volume` | It has a `nickname` in `owntone.conf` | Remove the nickname. Rename it in the panel |
| One TV sounds late | The TV's own processing | **Set up > Timing** |
| A TV refuses every code | It needs one connection for the whole pairing | [The pairing tool](SETUP.md#pair-a-tv-that-refuses-its-code) |
| The panel says the helper refused the key | The wrong text was on the clipboard | Copy the key again and paste it in the connection |
| No cover | Nothing has changed since login, or an advert is playing | Skip to the next song. See `nowplaying.log` |
| Dropouts, `lagMs` keeps growing | OwnTone was built without the timer fix | Apply `mac-timer.patch` and build again |
| OwnTone doesn't start after `brew upgrade` | A library it links to changed | Build it again |

## Checks before a change

None of these make a sound or touch a speaker.

```sh
node --test personal/airplay-speakers/tests/connector.test.js     # the panel, against a pretend OwnTone and helper
T=$(mktemp -d); H=personal/airplay-helper
bash $H/build.sh $T/helper && $T/helper --self-test                                # clocks, resampling, timing, levels
bash $H/build.sh $T/np "$PWD/$H/nowplaying.swift" && $T/np --self-test             # song details and covers
bash personal/airplay/owntone/pair-tv.sh --self-test                               # pairing (needs OwnTone's built source)
```

Also run `dashledge-package pack` on the panel: it applies Dashledge's rules. Look at the panel at 2560 × 720, in a half and in a short tile.

**Before a test with sound:** turn every speaker off, start low, play one speaker at a time, and never raise a limit without asking the people in the house. Turn everything off afterwards.

## Remove it

`bash personal/airplay-helper/uninstall.sh` stops everything and removes the helper and the login items. Then remove the plugin in Dashledge and, if you don't want OwnTone any more, `~/owntone_data`. That folder holds the pairings.
