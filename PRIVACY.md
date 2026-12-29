# Privacy

Dincharya is software you run yourself. There is no Dincharya company and no Dincharya server: the authors of this repository receive nothing from any installation.

## What it stores

- **From Google Health, with a person's permission, read-only:** heart rate, resting heart rate, heart-rate variability and heart-rate zones; sleep; steps, distance, workouts, zone minutes and energy; weight and body fat; breathing rate, blood oxygen, skin temperature and cardio fitness. It does not ask for location.
- **From the sign-ins:** the email address a person signs in with, an id of their Google account, and the token Google gave for reading their data.
- **From the person:** name, date of birth, sex, height, time zone and targets; blood tests, body scans and body measurements.

## Where it goes

- Into the database of the installation: a file on your machine, or a Durable Object of the Cloudflare account that runs it. Each person has a database of their own.
- Nowhere else. There are no analytics, no error reporting and no fonts or scripts from other servers. The only outgoing requests go to Google, and in the hosted version to Cloudflare: for the keys of its login and, where that is set up, to let the addresses of invited people through it.
- The browser keeps which person was picked, and no health numbers.

## Who can see it

- **In the app:** the people of the same household, and nobody else. People who were invited each have a household of their own.
- **The person who runs the server** can reach the stored data through their Cloudflare account, and the data is not encrypted against them. No setting changes this, because the server itself must read the data to compute the pages. The sign-up page says so before anyone joins.
- **Cloudflare** stores the data for the person who runs the server.

## How to remove it

- "Delete my account" in Settings deletes the person's database and ends the sync. The person who runs the server can do the same for an account they invited. Cloudflare can hold a recovery copy for up to 30 days.
- "Remove" beside a person of your household does the same for them. The first person of an installation stays: they can disconnect Google and delete their records, or the server itself can be deleted.
- With the online version, a deletion also asks Google to take back the permission. If Google does not answer, or if the same Google account is used by someone else there, the permission stays. You can always end it yourself at [Google Account, Connections](https://myaccount.google.com/connections).
- "Disconnect Google" deletes the synced data and keeps what was typed in.
- "Download the file" in Settings gives a person everything they typed in.
- On your own machine, delete the folder `data/` and the file `~/.config/dincharya/token-<id>.json`.

## If you host other people

Health data is a special category under the UK and EU GDPR and is protected in most countries. A household for itself is usually outside those laws; a server for other people may not be. Before you invite someone, tell them what you store and that you could read it, keep your Cloudflare and Google accounts behind two-step login, and delete an account when you are asked to. This page is not legal advice.
