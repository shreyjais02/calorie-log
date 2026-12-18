# The Calorie Log

A calorie tracker in the style of the "Daily Log" timeline. Snap a photo of your meal (or type it), Google Gemini estimates the calories and macros, and a daily budget bar fills up. Works on phone and desktop, syncs between devices, and hosts for free on GitHub Pages.

No build step. Plain HTML, CSS and JavaScript.

## Features

- Daily calorie limit from your age, sex, height, weight, target weight and timeframe (Mifflin-St Jeor), with a safety floor and warnings for unrealistic goals
- Photo or text meal logging through Gemini, with a review step before saving
- Portion adjuster, optional context note, meal type auto-guessed from time of day
- Edit or delete entries, and log to past days
- Favourites and recent foods for one-tap re-logging
- Protein, carbs and fat tracking with targets
- Weight log with chart and progress toward target; the daily limit recalculates as your weight changes
- Water tracker
- Consistency heatmap and on-target streak
- Metric or imperial units, light and dark theme
- Export and import as JSON, export as CSV
- Sync between devices through Supabase (optional)

## 1. Get a Gemini API key (free)

1. Open <https://aistudio.google.com/apikey> and create a key.
2. In the app: **Settings > Gemini API key > Save & test**.

The key is stored in your browser. It is sent only to Google. You can optionally tick "store the key in my private cloud account" so your other devices don't ask for it again.

## 2. Set up sync (free Supabase project)

Skip this to run in local-only mode. Data then stays in one browser, and you can still export and import backups.

1. Create a project at <https://supabase.com>.
2. Open **SQL Editor > New query**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql) and run it. This creates the tables with Row Level Security, so each account can only read its own rows.
3. Open **Project Settings > API**. Copy the **Project URL** and the **anon public** key into [`config.js`](config.js).
4. Optional but easier: **Authentication > Providers > Email**, turn off "Confirm email" so you can sign in right after creating the account.
5. After you host the site, add its address under **Authentication > URL Configuration > Site URL**, for example `https://YOUR-NAME.github.io/calorie-log/`.

The anon key is meant to be public. Do not put the `service_role` key anywhere in this project.

In the app, open **Settings**, create an account, and sign in with the same email and password on each device. Changes sync automatically and appear on other open devices within a moment.

## 3. Host on GitHub Pages

```
cd "calorie tracker"
git init
git add .
git commit -m "Calorie Log"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/calorie-log.git
git push -u origin main
```

Then on GitHub: **Settings > Pages > Build and deployment > Deploy from a branch > main / (root)**. Your site will be at `https://YOUR-NAME.github.io/calorie-log/`.

Because the site is public, anyone can open it, but they cannot see your data without your login.

## Notes

- Photo estimates are approximate (often within 20-30%). Use the portion adjuster and edit values before saving.
- The Gemini free tier has rate limits. If you hit them, the app tells you and you can add the meal manually.
- Photos are resized in your browser and sent to Google once. Only a tiny thumbnail is kept, and you can turn that off in Settings.
- Sync is last-write-wins per entry, and deletions sync too. Offline changes upload when you are back online.
- Calorie targets are general estimates, not medical advice.
