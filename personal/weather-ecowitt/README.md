# Ecowitt Weather for Dashledge

Live readings from your own Ecowitt station, in the FRASCA design system. Built for the HP2564 (Wittboy Pro) and other displays that have no local connection. It reads Ecowitt's cloud once a minute.

## Set up

1. Sign in at [ecowitt.net](https://www.ecowitt.net/) in a browser. Check that you see live readings.
2. In your user profile, create an **Application Key** and an **API Key**.
3. In Dashledge **Widget Studio**, choose **Load unpacked package** and pick this folder. Or install the zip.
4. On the widget's page, add a connection with the address `https://api.ecowitt.net/` and the **API Key**.
5. Add the widget to a page. Open its settings and paste the **Application Key**.

The station is found from your account. If you have several, enter the one you want under **Station MAC address**.

## What it shows

- Temperature, feels like, humidity, dew point, and today's high and low, with the last 24 hours as a curve.
- Wind on a compass. The arrow sits where the wind comes from.
- Rain today, this month and this year, and the current rate.
- Sunrise, sunset and UV. The moon's phase, and the date of the next full or new moon.
- Pressure, with its change over three hours.
- Pool temperature with its own 24-hour curve, from an Ecowitt pool thermometer. **Pool thermometer** in settings picks the channel if it is not found.
- Indoor temperature and humidity, and up to three extra sensors such as soil or lightning.
- Tap any tile for its last 24 hours. Tap the curve for a time.

**The sky** uses the sun's real height at your station. Cloud is an estimate from the station's own sun sensor, so shade on the sensor reads as cloud. At night the station cannot see cloud, so the words only say whether it is dry.

**Moving rain and wind** run only while it rains or blows. FRASCA bars endless decorative motion. This motion is a live reading, and one setting turns it off. Reduce Motion on the Mac does too.

**Test** on the connection only checks that Ecowitt can be reached. Ecowitt needs both keys to check either, so the widget itself says if one is wrong.

## Where your keys are

- The API Key is in Dashledge's credential store. This plugin's code never sees it.
- The Application Key is in the widget's settings and this plugin's storage on your computer. Dashledge can hold only one credential per connection. It cannot read your station without the API Key.

Never commit either key. This repository is public.

## Licenses

MIT for the code. STIX General and DejaVu Sans are under the licenses in `view/fonts`.
