# Lights & Climate for Dashledge: Philips Hue, Govee and Nest

One touch page for every light and the thermostat.

- **Faders:** drag up or down to dim, tap to set a level, drag to the bottom for off. In this widget's settings, **Light sliders** changes them to horizontal bars.
- **Color:** tap a light's color dot for a wheel, swatches, white warmth, color loop and blink. **Color picker** in settings picks the wheel, the swatches or both. On the touch display, tap the wheel or drag the Hue and Strength sliders.
- **Scenes:** your Hue scenes by room, with their colors. A Govee light's own scenes are in its color picker.
- **Rooms and zones:** dim, color or switch a whole room.
- **Look:** the FRASCA design system, edition 2.0. **FRASCA theme** in settings offers Midnight, Porcelain and Cerulean. Tokens and fonts come from CosimoRob/FRASCA. The only other colors are the lights' own.
- **Room glow:** the page behind the controls is lit by your lights, in their colors and at their levels. **Room glow** in settings offers Full, Soft and Off. It draws only while something changes.
- **Corners:** **Corners** in settings offers Rounded (the FRASCA product radius) and Square (the FRASCA brand corner).
- **Motion:** every movement answers a touch or a change in a light, on the FRASCA timing scale. Reduce Motion on the Mac turns it off.
- **Fit:** faders use one or two rows to fill the tile. Rooms that don't fit are under **More**, and extra lights are behind the arrows. Short tiles use bars.
- **Unreachable:** lights without power or signal move there, and return by themselves.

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

The interface uses the FRASCA type faces: STIX General and DejaVu Sans, under the licenses in `view/fonts`. The Phi Aperture on the loading screen is Rob Frasca's mark. The MIT license here does not cover it.
