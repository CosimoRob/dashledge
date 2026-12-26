# Lights & Climate for Dashledge: Philips Hue, Govee and Nest

Shows your Hue rooms and Govee lights on one touch page. On and off, brightness, color and white warmth.

## Install

1. Put this folder somewhere permanent, such as Documents.
2. In Dashledge, open Settings, then Studio, then **Load unpacked package**. Choose this folder.
3. Add a **Philips Hue** connection: your Bridge's address, such as `http://192.168.1.20/`.
4. Add a **Govee** connection: `https://openapi.api.govee.com/` and your Govee API key.
5. Add **Lights** to a page. Tap **Pair**, then press the round button on the Bridge within 30 seconds.

6. For a Nest thermostat, install the separate Nest helper first. Then add a **Nest thermostat** connection: `http://127.0.0.1:8377/` and the helper key.

Each connection works alone.

## Good to know

- **Hue** stays on your home network over plain HTTP. Changes made elsewhere show within about 5 seconds.
- **Hue key:** pairing creates a key kept in this plugin's Dashledge data file on your computer. It is not encrypted. It controls lights on your home network only.
- **Govee** goes through Govee's cloud. Your key stays in Dashledge's encrypted store. Changes made elsewhere can take a minute or more to show, because Govee limits requests.
- Govee's API has no rooms, so those lights share one Govee tab.
- Bluetooth-only Govee lights and Hue bulbs without a Bridge are not supported.

## Credits

Hue and Govee handling is adapted from [LumoBar](https://github.com/petrfilip/LumoBar) and LampControl (MIT). See LICENSE. Not made by or affiliated with Signify, Govee or Google.
