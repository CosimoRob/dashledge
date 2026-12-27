# Set it up from nothing

Allow about an hour. You need a Mac with macOS 26 or newer, the Xcode Command Line Tools (`xcode-select --install`), [Homebrew](https://brew.sh), Spotify and Dashledge 0.39.0 or newer. The full Xcode isn't needed.

The commands were run on Apple silicon. Run each block in the same Terminal window, from the top.

## 1. Build OwnTone

It goes in `~/owntone_data`, apart from the rest of the system.

```sh
REPO=~/dashledge-personal          # where you cloned this repository
D=$HOME/owntone_data; B=$(brew --prefix); mkdir -p "$D/src"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_UPGRADE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
brew install --formula automake autoconf libtool pkgconf gettext gperf bison flex libunistring confuse \
  libplist libwebsockets libevent libgcrypt json-c protobuf-c libsodium openssl@4 ffmpeg sqlite

cd "$D/src"
git clone https://github.com/libinotify-kqueue/libinotify-kqueue.git
git clone --branch 29.4 https://github.com/owntone/owntone-server.git

cd libinotify-kqueue && git checkout cc614f6
autoreconf -fvi && ./configure --prefix="$D/usr" && make -j8 && make install

cd ../owntone-server && git apply "$REPO/personal/airplay/owntone/mac-timer.patch"
export PATH="$B/opt/bison/bin:$B/opt/flex/bin:$PATH" ACLOCAL_PATH="$B/share/gettext/m4"
export PKG_CONFIG_PATH="$D/usr/lib/pkgconfig:$B/opt/sqlite/lib/pkgconfig:$B/opt/openssl@4/lib/pkgconfig"
export CFLAGS="-g -O2 -I$D/usr/include -I$B/include -I$B/opt/sqlite/include"
export LDFLAGS="-L$D/usr/lib -L$B/lib -L$B/opt/sqlite/lib -Wl,-rpath,$D/usr/lib"
export YACC="$B/opt/bison/bin/bison -y" LEX="$B/opt/flex/bin/flex"
autoreconf -fi && ./configure --prefix="$D/usr" --sysconfdir="$D/etc" --localstatedir="$D/var" --with-user="$USER"
make -j8 && make install
```

<details><summary>Versions this was built with</summary>

autoconf 2.73, automake 1.20, bison 3.8.2, confuse 3.4, ffmpeg 9.1_1, flex 2.7.26, gettext 1.0, gperf 3.3, json-c 0.19, libevent 2.1.13_1, libgcrypt 1.12.5, libplist 2.9.1, libsodium 1.0.23, libtool 2.6.2, libunistring 1.5, libwebsockets 5.1.0, openssl@4 4.1.1, pkgconf 3.0.11, protobuf-c 1.5.2_22, sqlite 3.55.0.

OwnTone links to Homebrew's libraries, so a later `brew upgrade` can stop it from starting. Build it again if that happens.
</details>

## 2. Set it up safely

Make the changes in [`owntone.conf.example`](owntone/owntone.conf.example) to `~/owntone_data/etc/owntone.conf`, and run `mkdir -p ~/owntone_data/media`.

**Give every speaker a low `max_volume` before any sound plays.** `dns-sd -B _airplay._tcp` lists their exact names. Raise a limit later, one step at a time, with someone listening.

## 3. Install the helper

```sh
bash "$REPO/personal/airplay-helper/install.sh"
```

This builds and tests the helper and the cover program, and starts them and OwnTone at login. macOS asks for two things. Allow both:

- **OwnTone:** to find devices on the local network. Without it, speakers are listed but don't turn on.
- **AirPlay Spotify Helper:** to record system audio, the first time a speaker is on.

In Spotify, keep the volume at 100%. Turning on **Normalize volume** at the **Normal** level keeps songs at a similar loudness.

## 4. Add the panel

1. In Dashledge, open **Settings > Studio > Load unpacked package** and choose `personal/airplay-speakers`. If it doesn't appear, make a ZIP and use **Install package…** instead. Making one needs [Rust](https://rustup.rs):

   ```sh
   cd "$REPO"
   cargo build --manifest-path src-tauri/package-core/Cargo.toml --bin dashledge-package
   src-tauri/target/debug/dashledge-package pack personal/airplay-speakers --out ~/Downloads/airplay-speakers.zip
   ```
2. Add an **OwnTone** connection: `http://localhost:3689/`.
3. Add a **This Mac** connection: `http://127.0.0.1:8378/`. Copy its key with:

   ```sh
   pbcopy < "$HOME/Library/Application Support/AirPlaySpotifyHelper/key"
   ```
4. Add **AirPlay Speakers** to a page.

An installed ZIP doesn't update itself. After a change, raise `version` in `widget.json`, pack it and install it again. Connections, groups and pages stay.

## 5. Pair TVs

Switch the TV on in the panel. If it shows a code, type it on the number pad. OwnTone remembers the pairing.

### Pair a TV that refuses its code

Some TVs refuse every code. OwnTone asks for the code on one connection, then pairs on another. One TV we tried accepted a code only when both used the same connection, probably because it makes a new code each time.

[`pair-tv.sh`](owntone/pair-tv.sh) uses one connection. It needs the OwnTone source you built in step 1.

```sh
cd "$REPO/personal/airplay/owntone"
bash pair-tv.sh "TV NAME" ~/owntone_data/tv.key
```

Type the code the TV shows when the box opens. After `PAIRED`, turn every speaker off and give OwnTone the key:

```sh
U=gui/$(id -u); D=$HOME/owntone_data; DB=$D/var/cache/owntone/songs3.db
launchctl bootout "$U/com.robfrasca.owntone"
while pgrep -f "^$D/usr/sbin/owntone " >/dev/null; do sleep 1; done
sqlite3 "$DB" ".backup '$DB.before-pairing'"; chmod 600 "$DB.before-pairing"
sqlite3 "$DB" "UPDATE speakers SET auth_key = CAST(readfile('$D/tv.key') AS TEXT) WHERE name = 'TV NAME'; SELECT changes();"
launchctl bootstrap "$U" ~/Library/LaunchAgents/com.robfrasca.owntone.plist
```

It must print `1`. A `0` means the name doesn't match. The TV must have been in OwnTone's list before.

## 6. Match by ear

1. Turn on two speakers and play a song with a strong beat. Stand the same distance from both.
2. If one sounds late, open **Set up > Timing** and tap **Earlier 50**, then finish with the 10s. Compare each speaker with the same one.
3. On a TV, choose the sound mode first. Extra processing adds delay.
4. Set levels with the faders, then a limit for each speaker in **Set up**.
5. Mark a TV and the soundbar connected to it **One at a time**.
6. **Save group**.
