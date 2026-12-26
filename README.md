# Weight Tracker

A simple weight tracker for your phone. It has no advertising and no tracking, and it saves to your own Dropbox.

- Record your weight each day, and your waist if you like.
- See a smooth trend through the daily ups and downs, and a chart of your waist.
- Set a goal, with a target date if you like, and see your weekly pace.
- Record meals with protein, fat and carbohydrate, and see daily totals.
- Do a short weekly check-in: see your trend, say how last week's action went and choose one small thing to do next.
- Add your weekly running distance and VO2 max at the check-in, and see them on the chart.
- Add workouts from HealthFit's FIT files and see distance, pace and heart rate. The app keeps only the summary, never your route.
- When you reach your goal, switch to **Keep it off** and the app watches a range of 2 kg either side.
- Use it without reception. It syncs when you're back online.

## Put it on your iPhone

1. Open the app's address in Safari, tap **Share**, then **Add to Home Screen**.
2. Open it from the home screen, tap the settings button at the top right, then **Connect Dropbox**.
3. Allow access. Dropbox shows a code. Copy it, return to the app, paste it and tap **Finish connecting**.

## Your data

Your records stay on your devices and in your Dropbox, in the app's folder under `Apps`. This repository holds only the app's code.

| File | Contents |
|---|---|
| `weights.json` | All records, used for syncing |
| `meals.csv` | Date, meal, protein, fat, carbohydrate and energy |
| `checkins.csv` | Weekly actions, how they went, distance run, other exercise and VO2 max |
| `workouts.csv` | Date, activity, distance, time, heart rate and energy |
| `weights.csv` | Date, weight, trend and waist, for R or Excel |

<details>
<summary>For developers</summary>

### Set up Dropbox

1. Go to <https://www.dropbox.com/developers/apps> and choose **Create app**, **Scoped access**, **App folder**, then give it a name.
2. On **Permissions**, tick `files.content.write` and `files.content.read`, then click **Submit**.
3. On **Settings**, add the app's exact web address under **Redirect URIs** (including capitals and the final slash), and allow public clients (PKCE).
4. Copy the **App key** into `config.js`. The key is not a secret.

### Read HealthFit's folder automatically (optional)

Create a second Dropbox app with **Full Dropbox** access and only the `files.metadata.read` and `files.content.read` permissions. Use the same redirect URI and public client setting, and put its key in `HEALTHFIT_APP_KEY` in `config.js`. The app asks for those two permissions only and reads `/Apps/HealthFitExporter`.

### Updating

Raise the version in both `config.js` and `sw.js`.

### Colours

The `Zissou1` palette from [karthik/wesanderson](https://github.com/karthik/wesanderson).

### Calculations

- Trend: exponential smoothing with a daily factor of 0.88, adjusted for gaps between readings.
- Weekly pace: a straight-line fit through the last 28 days, shown once there are 4 readings over 10 days.
- Sync: for each record, the more recent change is kept. Deleted records remain as markers.

</details>
