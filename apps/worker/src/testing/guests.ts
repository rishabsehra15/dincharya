/** A stand-in for the guests' policy in Cloudflare Access: what it holds, and each request made to it. */

export const GUEST_POLICY = {
  GUEST_POLICY_ACCOUNT: "acc",
  GUEST_POLICY_ID: "pol",
  GUEST_POLICY_TOKEN: "secret-token\n",
};

type Policy = { include: unknown[]; [setting: string]: unknown };

export function fakePolicy(emails: string[] = [], answer: (method: string) => Response | null = () => null) {
  const state = {
    policy: {
      id: "pol",
      reusable: true,
      app_count: 1,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
      name: "Guests",
      decision: "allow",
      session_duration: "720h",
      exclude: [],
      include: emails.map((email) => ({ email: { email } })),
    } as Policy,
    asked: [] as Array<{ method: string; url: string; headers: unknown; body: unknown }>,
    emails: () => state.policy.include.map((r) => (r as { email?: { email: string } }).email?.email),
    fetch: async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      state.asked.push({ method, url, headers: init.headers, body });
      const other = answer(method);
      if (other) return other;
      if (method === "PUT") state.policy = { ...state.policy, ...body };
      return Response.json({ success: true, result: state.policy });
    },
  };
  return state;
}
