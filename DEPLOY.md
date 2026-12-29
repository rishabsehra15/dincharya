# Put it online

Dincharya runs on Cloudflare's free plan: one Worker and Durable Objects, behind a Cloudflare Access login. You need a domain on Cloudflare and a Google Cloud project. Every step below is yours to do; nothing here runs on its own.

Try the cloud version on your own machine first:

```sh
npm install
cp apps/worker/wrangler.example.jsonc apps/worker/wrangler.jsonc
npm run dev:cloud     # the real Workers runtime on http://localhost:8787
```

The Access login is replaced by a fixed user there. That works only for a request to `localhost`.

## Steps

1. **Settings.** In `apps/worker/wrangler.jsonc` (git-ignored) set your own address in `routes` and `ORIGINS`. Give Dincharya a hostname of its own, not a path of a website: pages of one address share everything a browser keeps for it.
2. **Google: the API and a web client.** In [Google Cloud](https://console.cloud.google.com) create a project and enable the **Google Health API**. Under "Google Auth Platform", "Data Access", add `openid` and the three read-only Google Health scopes: `activity_and_fitness.readonly`, `health_metrics_and_measurements.readonly` and `sleep.readonly`. Under "Clients" create a client of type **Web application** with the redirect URI `https://YOUR-ADDRESS/oauth/callback`.
3. **Google: publish the app.** Under ["Audience"](https://console.cloud.google.com/auth/audience) choose user type External, then **Publish app**. See "Google's 7-day limit" below.
4. **Cloudflare Access.** In the Zero Trust dashboard add a self-hosted application for your address, with no path, and a policy that allows the addresses of the people you want. Set the session to a month, so that a phone is not asked every day. Copy the team domain and the application's **AUD tag** into `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. While `ACCESS_AUD` is empty the Worker refuses every request.
5. **Secrets.** In `apps/worker`:

   ```sh
   npx wrangler secret put OWNER_EMAILS          # you and those who share your household, separated by commas
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

   While `OWNER_EMAILS` is empty nobody gets in.
6. **Deploy.** `npm run build:cloud`, then `npx wrangler deploy` in `apps/worker`.
7. **Check it from outside, before you sign in.**

   ```sh
   node tools/check-deploy.mjs https://YOUR-ADDRESS --team YOUR-TEAM.cloudflareaccess.com
   ```

   Every private path must be refused without a login. If a check fails, do not sign in. Correct the Access application, or go back to the version before with `npx wrangler rollback` in `apps/worker`, and check again.
8. **Sign in.** Dincharya asks for your name, date of birth, sex and height, then opens Settings: choose "Connect Google". Google says that it has not verified the app: choose "Advanced", then continue. The first sync reads about 13 months and takes some minutes.

## Google's 7-day limit

While the app's publishing status is "Testing", Google ends every login after 7 days, and only listed test users can sign in. Publishing it ends both. (Checked on 22 December 2026: [OAuth 2.0](https://developers.google.com/identity/protocols/oauth2#expiration), [publishing status](https://support.google.com/cloud/answer/15549945).)

- A published app that Google has not verified shows a "Google hasn't verified this app" page at sign-in, and may have at most 100 users in its lifetime. For a household and some friends that is enough. To serve more people, Google asks for verification and a yearly paid security assessment ([Google Health API](https://developers.google.com/health/app-verification)).
- Logins made before publishing still end on their date. Each person signs in once more after it.
- Dincharya shows when a login is about to end, two days ahead, on Today and on Together.

## Invite someone

A person you invite has an account of their own. You do not see their pages and they do not see yours.

1. In Settings, "Invited people", enter the Google address they will use.
2. Add the same address to the policy of your Access application. Dincharya can do this for you (below).
3. "Copy message" gives you a text with the link and what they need to know. Send it to them.

Taking an address off the list deletes that account and its data. They can delete it themselves in Settings.

The Access policy is a list of addresses on purpose. A policy that lets in any Google account would leave one lock where there are two, and strangers would use up the seats of the free plan.

### Make an invitation one step

Dincharya can add an invited address to your Access policy by itself, and take it out when the account is removed. Set it up once:

1. In the [Zero Trust dashboard](https://one.dash.cloudflare.com/), under "Access controls", "Policies", you need a policy with the action **Allow** and an "Include" rule for **Emails**. The one you made in step 4 will do, when no other application uses it: a guest of Dincharya must not become a guest of your other pages. Keep your own address in it. Its id is in the address of its page.
2. Create an [API token](https://dash.cloudflare.com/profile/api-tokens) with one permission, **Account, Access: Policies, Edit**, for this account only.
3. In `apps/worker/wrangler.jsonc` set `GUEST_POLICY_ACCOUNT` to the id of your Cloudflare account and `GUEST_POLICY_ID` to the id of the policy. Run `npx wrangler secret put GUEST_POLICY_TOKEN` in `apps/worker`, and deploy.

The next invitation also adds everyone you invited before. Dincharya changes only the addresses of guests in that policy, and never takes out one of `OWNER_EMAILS`. When Cloudflare does not answer, nobody is invited; an account that is removed is removed all the same, and its address leaves the policy with the next invitation or removal.

Treat the token like a password. It can read and change the policies of every Access application in your account, so a thief could open those, or lock you out. Of Dincharya it opens the login and no account: the Worker still checks every token of Access and its own list of accounts. Do not give it a wider permission. "Zero Trust, Edit" would work too, but it can also change how people log in, and with that a thief could pose as you. (Checked on 29 December 2026: [the API](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/policies/methods/update/), [permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/).)

Before you invite anyone, read [PRIVACY.md](PRIVACY.md): you become the keeper of their health data.

## Update

```sh
git pull
npm install
npm run build:cloud
cd apps/worker && npx wrangler deploy
```

Then run the check of step 7 again. A deploy keeps all data.

## Settings

| Name                   | Where                 | What                                                    |
| ---------------------- | --------------------- | ------------------------------------------------------- |
| `ACCESS_TEAM_DOMAIN`   | `wrangler.jsonc` vars | Your Access team, `NAME.cloudflareaccess.com`           |
| `ACCESS_AUD`           | `wrangler.jsonc` vars | Audience tag of the Access application; empty is closed |
| `ORIGINS`              | `wrangler.jsonc` vars | Dincharya's own address                                 |
| `BASE_PATH`            | `wrangler.jsonc` vars | Empty: Dincharya is at the root of its address          |
| `ALIAS_PATH`           | `wrangler.jsonc` vars | Not needed: an older path on another site to forward    |
| `OWNER_EMAILS`         | `wrangler secret put` | The household that runs the server; empty is closed     |
| `GUEST_POLICY_ACCOUNT` | `wrangler.jsonc` vars | Not needed: the Cloudflare account of that policy       |
| `GUEST_POLICY_ID`      | `wrangler.jsonc` vars | Not needed: the Access policy that lets guests in       |
| `GUEST_POLICY_TOKEN`   | `wrangler secret put` | Not needed: the token that may change policies          |
| `GOOGLE_CLIENT_ID`     | `wrangler secret put` | The web OAuth client                                    |
| `GOOGLE_CLIENT_SECRET` | `wrangler secret put` | The web OAuth client                                    |

The Worker has no `workers.dev` address and no preview addresses, so the address behind Access is its only entrance. Query strings are left out of its logs, because Google's redirect carries a code there. Durable Objects keep 30 days of point-in-time recovery.

Never rename the Worker of a running deployment: its name also names its storage, and a renamed one starts empty.
