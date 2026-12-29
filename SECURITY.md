# Security

Dincharya holds health data, so a small hole is a serious one. Reports are welcome.

## Report a problem

Use **Security, Report a vulnerability** on this repository's GitHub page. Please do not open a public issue, and never put health data, tokens or addresses in a report: describe the steps with the demo or with invented data. You can expect a first answer within a week.

Fixes are made for the newest version on `main`.

## What it defends

| Threat                                                  | Defence                                                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| A stranger opens the site                               | Cloudflare Access at the edge; the Worker checks the signed token again; an account is needed after that            |
| A setting is missing                                    | Closed: with no Access audience or no owner addresses every request is refused                                      |
| The token for invitations is stolen                     | It can change the policies of Access and not the login itself; an account is still needed after the login           |
| One user reaches another user's data                    | The API of a household is made over its own people only; another id is answered as one that does not exist          |
| A person makes themselves a member by editing a profile | Membership comes from the accounts table alone                                                                      |
| Someone links their Google account to another person    | A sign-in is bound to the user who started it, uses PKCE and a random state, and can be finished once               |
| A page of another site sends a request                  | Origin, fetch-site and a custom header are checked on every write                                                   |
| A tab stays open after another person signs in          | Every request carries a word for its login; the wrong word gets no data                                             |
| A script is injected                                    | A strict Content Security Policy with no outside sources; no health numbers in browser storage                      |
| A secret or a real person's data is committed           | `tools/public-safe.mjs` runs in the tests and before each commit; Gitleaks and GitHub push protection               |
| A dependency turns bad                                  | Few dependencies, a lock file, `npm audit`, Dependabot, CodeQL and dependency review; CI actions are pinned by hash |

## What it does not defend

- **The person who runs the server.** They can read what is stored. See [PRIVACY.md](PRIVACY.md).
- **A stolen device or session.** Whoever holds an open session sees that person's pages.
- **The local version against other users of the same computer.** It has no login; it listens on `127.0.0.1` only. Files are protected by the rights of your user account.
