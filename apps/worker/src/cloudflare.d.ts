/**
 * The few Cloudflare runtime types this adapter uses, written out by hand. The official type
 * package declares its own Request, Response and fetch, which clash with Node's in a repository
 * whose tests run on Node; these cover only what is called here.
 */

declare module "cloudflare:workers" {
  export class DurableObject<Env = unknown> {
    protected ctx: import("./env.ts").DurableState;
    protected env: Env;
    constructor(ctx: import("./env.ts").DurableState, env: Env);
  }
}
