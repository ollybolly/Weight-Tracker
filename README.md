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

## Getting started

You need a Dropbox account, and a free one is enough. You don't need to create a Dropbox "app" or an app key: that's already done, and those steps are only for people running their own copy.

If the app isn't yours, ask its owner to let other people connect before you start.

### On an iPhone

1. Open **https://ollybolly.github.io/Weight-Tracker/** in Safari, tap **Share**, then **Add to Home Screen**.
2. Open the app from your home screen, tap the settings button at the top right, then tap **Connect Dropbox**.
3. Sign in to Dropbox if it asks, and allow access. Dropbox shows a code. Copy it.
4. Go back to the app, paste the code and tap **Finish connecting**.

The label at the top of the screen says **Synced** once it has worked. Open the app from your home screen each time, because Safari keeps its records separately until you connect Dropbox there too.

### On a computer

Open the same address, go to **Settings** and click **Connect Dropbox**. When you allow access, Dropbox returns you to the app, with no code to copy. Connect the same Dropbox account on each device to see the same records.

### Without Dropbox

The app works without it, but your records stay on that one device and have no backup.

### If it doesn't connect

- **Dropbox says you can't connect to this app, or that it has reached its user limit:** the owner needs to allow more users. See [Letting other people connect](#letting-other-people-connect).
- **The code doesn't work:** codes expire quickly and work once. Tap **Connect Dropbox** again for a new one.
- **It says "Sync failed":** tap the label to see why. If it keeps happening, disconnect in **Settings** and connect again. Your records stay on the device.

## Bring in workouts automatically (optional)

HealthFit can save workouts to iCloud Drive, and an iPhone Shortcut can send them on to the app. **Settings**, then **Set up the Shortcut** has the steps. The Shortcut uploads to the `workouts` folder inside the app's own Dropbox folder. The app reads each workout, then deletes that copy.

## Your data

Your records stay on your devices and in your own Dropbox, in the app's folder under `Apps`. The app can't see anything else in your Dropbox. Each person connects their own account, so nobody else sees your records. This repository holds only the app's code.

The CSV files open in R or Excel.

| File | Contents |
|---|---|
| `weights.json` | All records, used for syncing |
| `meals.csv` | Date, meal, protein, fat, carbohydrate and energy |
| `checkins.csv` | Weekly actions, how they went, distance run, other exercise and VO2 max |
| `workouts.csv` | Date, activity, distance, time, heart rate and energy |
| `weights.csv` | Date, weight, waist and body fat, each with its trend |

## For developers and owners

You don't need these notes to use the app.

### Run your own copy

You need this section only if you want your own version of the app at your own address.

1. Fork this repository. In **Settings**, then **Pages**, choose **Deploy from a branch**, `main` and `/ (root)`. The app's address is then `https://<your-github-name>.github.io/Weight-Tracker/`.
2. Go to <https://www.dropbox.com/developers/apps> and choose **Create app**, **Scoped access**, **App folder**, then give it a name.
3. On **Permissions**, tick `files.content.write` and `files.content.read`, then click **Submit**.
4. On **Settings**, add your app's exact web address under **Redirect URIs**, including capitals and the final slash. Set **Allow public clients (Implicit Grant & PKCE)** to **Allow**.
5. Copy the **App key** into `config.js`. The key is not a secret. Don't publish the App secret, which this app doesn't use.

### Letting other people connect

A new Dropbox app accepts only its owner's account. To let other people in, open the app in the [Dropbox App Console](https://www.dropbox.com/developers/apps) and click **Enable additional users** on its **Settings** tab. Up to 500 accounts can then connect. Once 50 have connected, Dropbox gives you two weeks to get production approval, which is free, before it stops new people joining.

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

