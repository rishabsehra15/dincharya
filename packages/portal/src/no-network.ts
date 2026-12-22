/** Test set-up: no test may reach the network. A request no test stands in for fails loudly. */
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`unexpected network request to ${String(input).split("?")[0]}`);
}) as typeof fetch;
