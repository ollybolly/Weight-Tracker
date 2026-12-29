# Weight Tracker

![The app in use: today's weight and goal, the weight trend, and the effort, energy and fitness measures](docs/images/hero.jpg)

**Open the app:** https://ollybolly.github.io/Weight-Tracker/

A simple weight and fitness tracker for your phone. It has no advertising and no tracking, and it saves to your own Dropbox. It's a web app, so there's nothing to install from the App Store, and it works without reception.

To look around first, open the app and tap **Look around with sample data**. The pictures on this page use the same made-up records.

## What it does

### Weight, waist and body fat

Record your weight each day, with waist and body fat at the same time or separately. Each has a chart with a smooth trend through the daily ups and downs, and waist and body fat show a rate of change once you have four weeks of measurements. Set a goal weight, with a target date if you like, and see your weekly pace.

![Recording weight, waist and body fat, and the waist and body fat charts](docs/images/measurements.png)

### Running and other workouts

Add workouts from HealthFit's FIT files, by hand or automatically. See distance, pace and heart rate, and how each run compares with earlier runs of a similar pace and length. The app keeps only the summary, never your route.

![Weekly running distance, the workout list and the details of one run](docs/images/training.png)

### Effort, energy and fitness

- **Effort:** how far you've run in the past 7 days, and time spent on other exercise.
- **Energy:** your estimated daily deficit as a range, worked out from your weight trend. It appears after four weeks of weigh-ins.
- **Fitness:** your heart rate at a similar pace, compared with earlier months.

### Check-ins, food and keeping it off

- **Weekly check-in:** see your trend, say how last week's action went and choose one small thing to do next.
- **Food diary:** record meals with protein, fat and carbohydrate, and see daily totals and a 7-day average.
- **Keep it off:** when you reach your goal, the app watches a range of 2 kg either side.

![The weekly check-in, the food diary and the Keep it off range](docs/images/habits.png)

## Put it on your iPhone

1. Open **https://ollybolly.github.io/Weight-Tracker/** in Safari, tap **Share**, then **Add to Home Screen**.
2. Open it from the home screen, tap the settings button at the top right, then **Connect Dropbox**.
3. Allow access. Dropbox shows a code. Copy it, return to the app, paste it and tap **Finish connecting**.

## Bring in workouts automatically (optional)

HealthFit can save workouts to iCloud Drive, and an iPhone Shortcut can send them on to the app. **Settings**, then **Set up the Shortcut** has the steps. The Shortcut uploads to the `workouts` folder inside the app's own Dropbox folder. The app reads each workout, then deletes that copy.

## Your data

Your records stay on your devices and in your Dropbox, in the app's folder under `Apps`. This repository holds only the app's code.

The CSV files open in R or Excel.

| File | Contents |
|---|---|
| `weights.json` | All records, used for syncing |
| `meals.csv` | Date, meal, protein, fat, carbohydrate and energy |
| `checkins.csv` | Weekly actions, how they went, distance run, other exercise and VO2 max |
| `workouts.csv` | Date, activity, distance, time, heart rate and energy |
| `weights.csv` | Date, weight, waist and body fat, each with its trend |

<details>
<summary>For developers</summary>

### Set up Dropbox

1. Go to <https://www.dropbox.com/developers/apps> and choose **Create app**, **Scoped access**, **App folder**, then give it a name.
2. On **Permissions**, tick `files.content.write` and `files.content.read`, then click **Submit**.
3. On **Settings**, add the app's exact web address under **Redirect URIs** (including capitals and the final slash), and allow public clients (PKCE).
4. Copy the **App key** into `config.js`. The key is not a secret.

### Updating

Raise the version in both `config.js` and `sw.js`.

### Colours

The `Zissou1` palette from [karthik/wesanderson](https://github.com/karthik/wesanderson).

### Calculations

- Trend: exponential smoothing with a daily factor of 0.88, adjusted for gaps between readings.
- Weekly pace: a straight-line fit through the last 28 days, shown once there are 4 readings over 10 days.
- Daily deficit: a straight-line fit through the past 4 to 8 weeks of weights, at 32,200 kJ per kilogram, shown as a range of two standard errors. Food and workout energy are left out because both are too inaccurate to subtract.
- Fitness: average heart rate in the past 4 weeks against the 8 weeks before, using runs of at least 3 km within 15 seconds per km of the same pace.
- Sync: for each record, the more recent change is kept. Deleted records remain as markers.

</details>
