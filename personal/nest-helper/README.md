# Nest helper for the Dashledge Lights plugin

Controls a Nest thermostat over Matter on your home network. No Google Cloud account and no cloud relay.

**Needs:** a Mac on the same network, Node.js 22.13 or newer (nodejs.org), and a Nest that supports Matter: Nest Learning Thermostat (4th gen) or Nest Thermostat (2020).

## Install

1. Set up the thermostat in Google Home first.
2. Unzip this folder. Open Terminal, type `bash `, drag `install.sh` into the window, and press Return.
3. Enter the pairing code from Google Home when asked.
4. In Dashledge, add a **Nest thermostat** connection: `http://127.0.0.1:8377/` and the key the installer copied.

Run `uninstall.sh` the same way to unpair and remove everything.

## Security

- Listens on this Mac only. Other devices can't reach it. Every request needs the key.
- The key and Matter pairing data are in `~/Library/Application Support/LightsNestHelper`, readable by your Mac user only. They are not encrypted.
- Never sets a temperature outside 50 to 90 °F.

Built on matter.js (Apache-2.0), downloaded from npm at install. Not made by or affiliated with Google.
