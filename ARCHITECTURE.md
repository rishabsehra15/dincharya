# Architecture

How Dincharya is put together, and the rules its code keeps. To run it, see [README.md](README.md); to put it online, [DEPLOY.md](DEPLOY.md).

## Packages

```
packages/engine         all maths and the page views; pure functions, no I/O
packages/google-health  Google Health API client and OAuth (fetch and Web Crypto only)
packages/store          one person's store on any synchronous SQLite
                          "@dincharya/store"       the store itself
                          "@dincharya/store/node"  driver for a local file (better-sqlite3)
                          "@dincharya/store/do"    driver for a Durable Object's SQL storage
packages/portal         the server itself: sync, the API of one person, the API of a household
packages/demo           two invented people and a server over them, for the demo, the sample and the tests
apps/server             your own machine: files for tokens and seeds, static files, the sync timer
apps/worker             the cloud: Worker, Durable Objects, wrangler config, build script
apps/web                the web app (React, Vite)
tools                   check-deploy.mjs (the gate after a deploy), check-papers.mjs (the studies against
                        PubMed), public-safe.mjs (nothing private in a commit), shot.mjs (screenshots)
```

`packages/engine`, `google-health`, `store` (without its Node driver) and `portal` import nothing from Node; a test checks it. The two apps are thin adapters around them.

**Storage.** Each person has one SQLite database. Dense series (heart-rate samples, heart-rate minutes, step and distance spans) are kept in day buckets: one row per series and UTC day, holding a compact JSON array. Three months of one person are about 500 bucket rows instead of 260,000 rows, which keeps the cloud far below its daily row limits. Sleep, workouts, daily summaries, totals, records and settings are one row each. A database of schema 1 is moved to this layout when it is opened, in one transaction.

**Sync.** A sync is a round: every data type is read up to one fixed moment. A round is done in ticks. One tick sends at most about 40 requests to Google and runs at most about 20 seconds, saves where it stopped, and the next tick goes on from there. The local server runs the ticks of a round one after another; the cloud runs one tick per alarm.

**Late and deleted data.** A round reads the last 2 days again, and once a day the last 14 (heart rate: 7), because a tracker that was away from its phone uploads late. A window that is read again is replaced whole, so what was deleted at Google goes here too. What arrives or is deleted later than that is not seen until the person signs in with Google anew after "Disconnect Google".

**Households.** Every login belongs to one household, and a household is a wall. The addresses in `OWNER_EMAILS` share the household that runs the portal; everyone else is invited by address and gets a household of their own, for one person. Dincharya's object makes one API per household, over a list that holds that household's people only. A person of another household is therefore not filtered out of an answer: for that API they do not exist, and an id of theirs gets the same answer as an id nobody has. Membership is decided by the accounts table alone and never by an address written in a profile (`apps/worker/src/accounts.ts`; the wall is tested in `accounts.test.ts`).

**Whose account.** Two Google accounts are never stored together, and only a sign-in decides whose account a store holds.

- Google's sign-in names the account with an id that never changes (`sub`, from the `openid` scope). The sign-in is committed in one step: the same account keeps the history; another account, or a history from before accounts were noted, clears the synced data and everything is read again. The profile and what was typed in always stay.
- In a household, one Google account belongs to one person. A sign-in that comes back with the account of another person is refused before anything is changed, and Settings says so. Another household is not asked: only somebody who can sign in to that Google account can link it there, and a refusal would tell them that the account is known here.
- A sign-in that was started again, or whose answer arrives late, is dropped. A Google sign-in can be finished only by the user of the portal who started it.
- A sync never decides whose account it is and never deletes history. A round belongs to the sign-in it started under, and every write of a round first checks, in the same transaction, that this is still the sign-in of the store; if not, nothing is written.
- As a last check, a sync window that holds a record of another account is refused whole, and Settings says to sign in again.
- When Google refuses a saved login, the person shows as not connected until they sign in again.

**Who is signed in to the website.** The portal gives every verified login an opaque word. A tab asks for nothing personal until the portal has said which login is signed in; from then on every request of the tab carries that word. When another login has signed in since (the same browser, another account), the portal refuses the request and the page loads again, so a tab left open never shows or changes anything under the login that was signed in before. A person picked in the browser is kept together with the word of the login that picked them, and counts only while that login is signed in.

A store without the id of its account keeps syncing. At its next sign-in the synced history is cleared and read again once.

**Steps.** The raw step records are what is synced and stored. The merged steps, an app's whole-day totals and the daily totals are computed from the stored raw records, for the days around each sync window, so they are the same however the history was cut into windows; a test checks this on 300 generated histories. A data type that holds nothing reads its whole first-sync period again once a day, so history that appears later is found. A record that runs over midnight gives each day its own part.

**Days.** A person's day is that of the clock their tracker carried: a step record brings its own offset, and nights and workouts are placed by the clock of the heart-rate readings around them. On the day the clock goes back, the hour that comes twice is one hour on the day's charts. Together compares everyone on one day, the latest that has come for all of them.

**Memory.** An analysis keeps its data, a year of heart rate per minute among it, as typed arrays. At most two analyses of a person are in memory, also while a new one is built.

**In the cloud.**

```
browser -> Cloudflare Access (Google sign-in) -> dincharya.example.com
   every request             Worker: checks the Access token again; nothing is served without it
   files of the web app      then taken from the static assets, with the security headers added
   /api/*, /oauth/*          then handed on to
        PortalDO   (one)             accounts, invitations, lists of people, Together page
        PersonDO   (one per person)  that person's SQLite store, Google token,
                                     API, and the alarm that syncs every 15 minutes
```

**Why its own address.** The portal does not live under a path of the website. Pages of one address share everything a browser keeps for it, so a script on any page of the website could call Dincharya's API with the visitor's sign-in. On `dincharya.example.com` nothing else shares Dincharya's origin. For the same reason no health number is kept in the browser's storage.

The design fits the Workers Free plan as documented on 2026-12-01: the Worker itself only checks a token and passes a file or a request on (its limit is 10 ms CPU per request); all computing happens inside Durable Objects (30 s CPU per request); a sync tick stays under the 50 outgoing requests of one invocation; day buckets keep storage rows far below 100,000 written and 5 million read a day.

## The sample

`npm run sample` builds the web app as a set of plain files that need no server. A worker of the page holds the demo's two invented people and answers the app's API requests with the same code that runs on a real server, so nothing leaves the browser (`apps/web/src/sample`). Its pages are told apart after the `#`, so any web server can host it under `/dincharya/demo/`.

## How the numbers are made

Each number names its method, its studies and the grade of its evidence. The methods are in `packages/engine/src/science.ts`, the studies in `papers.ts` beside it, and the Research page lists them all. A grade says how well the research supports the way Dincharya uses the number, not how good a single paper is: strong, moderate, early, or a choice of our own. The rules that hold everywhere:

- A signal is judged against your own range, not a population average. Until there are enough nights, the page says how many are still needed.
- Distance, heart rate and sleep come from Google's reconciled streams, so two devices are never counted twice. Steps are merged by Dincharya from the raw records (tracker, then watch, then phone), because Google's merge adds an app's whole-day step total, such as WHOOP's, on top of the measured records. A day's steps are the larger of the merged records and that app's total, never their sum. Breathing rate, blood oxygen and skin temperature baselines use only the make of the newest tracker, because makes measure them differently. HRV is used from Fitbit and Google trackers only, because others can record another measure (SDNN).
- Where the tracker gives its own number for the same thing (resting heart rate, workout heart rate, vigorous minutes, zone minutes, zone thresholds), the page shows both. On the charts the tracker's number is an open grey ring, or a dashed grey line when the columns are narrow.
- Sleep stages and sleep scores are left out: a wrist tracker agrees only moderately with a sleep laboratory on stages.
- Orange means one thing: outside your range or target. Each value has one state (outside, inside, still forming, no data), decided once in the engine; every page takes its colour and its words from it.
- While the sleeping heart rate range rests on fewer than 14 nights, the Headroom score is provisional: it is shown smaller, marked, and gives no verdict; the action is the plan for the day only.

## Pictures and previews

`node tools/shot.mjs --out <dir> --viewport 390x844 --dpr 2 --touch --person me --full --check http://127.0.0.1:8485/` takes phone or desktop pictures of a running app with headless Chrome; `--dark` takes the dark theme. `--check` lists sideways overflow and controls under 44px; `--click` opens a menu first; `--open "details"` opens every table and note, so that the check covers them too. Take pictures of the demo only, never of real data that leaves your machine.

To try a change on a copy of real data, start a second server with folders of its own: `DINCHARYA_DATA_DIR`, `DINCHARYA_CONFIG_DIR` and `DINCHARYA_PORT`. A server refuses a folder that another running server holds. Point the web app's dev server at it with `DINCHARYA_API=http://127.0.0.1:<port>`. To sign in to Google from the dev server, start the API with `DINCHARYA_WEB_ORIGIN=http://127.0.0.1:5173`.

Other settings of the local server: `DINCHARYA_PROFILE` (`me`, the id of the default person) and `DINCHARYA_SYNC_EVERY_MIN` (15).

## Where things are on your machine

| Path                                  | What                                                          |
| ------------------------------------- | ------------------------------------------------------------- |
| `packages/engine/src/science.ts`      | Every method, its grade, its limits and what each study found |
| `packages/engine/src/papers.ts`       | Every study, listed once                                      |
| `data/portal-<id>.db`                 | One person's pulled data and records (git-ignored)            |
| `data/seed-<id>.json`                 | Profile and records to load, each record once (git-ignored)   |
| `~/.config/dincharya/client.json`     | OAuth client, outside the repository                          |
| `~/.config/dincharya/token-<id>.json` | One person's login token, mode 0600                           |
