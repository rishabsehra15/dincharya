<img src=".github/logo.svg" alt="" width="72" height="72">

# Dincharya

**Your health. With public research.**

A daily score from your favourite tracker, on a server of your own. Every number names the studies behind it, says how strong they are, and shows its formula. _Dincharya_ is Hindi for daily routine.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/dincharya-dark.webp">
  <img src=".github/dincharya.webp" alt="Dincharya on a desktop and on a phone. The desktop shows a score of 93 with a button that says 8 studies. The phone shows what that button opens: the grade of the evidence, the sum behind the score, and the first study. The people are invented.">
</picture>

A 2025 review looked at 14 health scores from 10 makers of wearables. None had disclosed its exact formula, and few had shown that the score works ([Doherty 2025](https://doi.org/10.1515/teb-2025-0001)). Dincharya does the opposite:

- **105 research sources, each one named.** Tap a number to read what each study found, how many people it had, and the paper itself.
- **We grade our own evidence.** Of 30 numbers, 4 rest on strong evidence, 14 on moderate and 9 on early evidence, and 3 are our own choice. The daily score is one of the early ones, and it says so.
- **The whole sum, in the open.** Three signals, three weights, one score. The code that adds them up is here.
- **Your normal, not the average.** A signal is out of range only against your own last weeks. With too few nights the page says how many are missing.
- **One thing to do.** One score, one action, one reason. Everything else waits until you ask.
- **Yours to run.** On your own computer, or on Cloudflare's free plan. No subscription, no analytics, no adverts.

It is for a person who wants to see the evidence, for a household that looks at its days together, and for friends they invite, who see only their own pages.

Dincharya is not a medical device. It does not diagnose, and it does not replace a doctor. It is for adults.

## Try it with invented people

You need a current Node 22 or 24, or later.

```sh
npm install
npm run demo          # http://127.0.0.1:8485
```

No account is needed and nothing is stored.

## Run it with your own data

You need a tracker or watch whose data is in Google Health, and a Google Cloud project. The project is free and needs no payment card. Heart-rate variability is used from Fitbit and Google trackers only; with another make the score rests on the other two signals.

**On your own machine**, for you alone. The server listens on `127.0.0.1` only.

1. In [Google Cloud](https://console.cloud.google.com) create a project and enable the **Google Health API**. Under "Google Auth Platform", "Data Access", add `openid` and the three read-only Google Health scopes: `activity_and_fitness.readonly`, `health_metrics_and_measurements.readonly` and `sleep.readonly`.
2. Under "Clients" create a **Desktop app** client and save its JSON as `~/.config/dincharya/client.json`.
3. Under "Audience" choose "Publish app". Without it Google ends your login every 7 days ([why](DEPLOY.md#googles-7-day-limit)).
4. Start it and open http://127.0.0.1:8484. It asks for your name, date of birth, sex and height, then opens Settings: choose "Connect Google". Google says that it has not verified the app, because it is your own: choose "Advanced", then continue.

   ```sh
   npm install
   npm run build
   npm start
   ```

Your data is in the folder `data/`; keep a copy of it. To update, run `git pull` and the three commands again.

**On the web**, for your phone, your household and friends: [DEPLOY.md](DEPLOY.md).

## The pages

| Page     | What it answers                                                                     |
| -------- | ----------------------------------------------------------------------------------- |
| Today    | One score (Headroom, 0 to 100), what to do today, and the signals of the last weeks |
| Together | Everyone in your household side by side, and your nights on one clock               |
| Week     | What needs a change this week; planned sessions against done                        |
| Sleep    | Length, regularity, bedtime, 28 nights on the clock                                 |
| Heart    | Night signals against your own range, cardio fitness, zones                         |
| Training | Load, easy and hard, each session with Dincharya's and the tracker's numbers        |
| Body     | Weight trend and rate, body scans, waist                                            |
| Move     | Steps, still time, brisk minutes                                                    |
| Patterns | Which of your habits go with better or worse nights, tested for chance              |
| Record   | Blood tests, body scans and tape measurements: typed in or imported                 |
| Research | Every source: by the question it answers, by its kind, and by its strength          |

A sync runs every 15 minutes. Dincharya never asks for daily input. Where the tracker has a number of its own for the same thing, you see both.

## Your data

- Dincharya asks Google for read-only access, and not for your location.
- Your data stays in the database you run. It talks to Google, and online to Cloudflare, which hosts it for you. It talks to nobody else.
- Health numbers are never kept in the browser's storage.
- If you host other people, you hold their health data. [PRIVACY.md](PRIVACY.md) says what that means.
- Found a security problem? [SECURITY.md](SECURITY.md) says how to report it privately.

## Develop

```sh
npm run dev           # the API, and Vite on http://127.0.0.1:5173
npm run check         # types, lint and all tests
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains the packages, the storage, the sync and how the numbers are made. [CONTRIBUTING.md](CONTRIBUTING.md) has the rules for changes, [PRODUCT.md](PRODUCT.md) the product decisions and [DESIGN.md](DESIGN.md) the visual ones. Know a better study for one of the numbers? That is the most useful issue you can open.

## Licence

[MIT](LICENSE). Google, Google Health and Fitbit are trademarks of Google LLC. Dincharya is an independent project and is not made or endorsed by Google.
