# Contributing

Thank you for looking. Bug reports, fixes, better methods and better studies are welcome. For a new feature, open an issue first: Dincharya says no to a lot, and [PRODUCT.md](PRODUCT.md) says why.

## Never share health data

Do not put real health data in an issue, a test, a screenshot or a commit, not even your own. Use `npm run demo` for pictures and the synthetic person in `packages/engine/src/fixture.ts` for tests.

Turn on the check that runs before each commit:

```sh
git config core.hooksPath .githooks
```

It refuses databases, exports, tokens, pictures outside their two folders and real email addresses. Put words that must never leave your machine, such as names and domains, in a file `.private-words`, one on each line; the file is ignored by Git.

## Rules for a change

- `npm run check` passes: types, lint and all tests.
- New logic has a test. A bug fix starts with a test that fails.
- A change to a number changes its method in `packages/engine/src/science.ts` in the same step: what it does, its studies, its grade and its limits.
- A study is listed once, in `packages/engine/src/papers.ts`. Read the paper or its abstract yourself, write down what it found and how many people it had, and run `node tools/check-papers.mjs`, which compares every title and year with PubMed. A finding against the number belongs there too.
- A change to who can see what has a test in `apps/worker/src/accounts.test.ts` for both sides of the wall.
- `packages/engine`, `google-health`, `store` and `portal` import nothing from Node; a test checks it.
- Text on a page follows "Language" in [PRODUCT.md](PRODUCT.md). Colours and marks follow [DESIGN.md](DESIGN.md).
- A new dependency needs a reason in the pull request.
