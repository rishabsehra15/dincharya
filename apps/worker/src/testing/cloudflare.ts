/** Stands in for the "cloudflare:workers" module when the tests run on Node. */

export class DurableObject<Env = unknown> {
  constructor(
    protected ctx: unknown,
    protected env: Env,
  ) {}
}
