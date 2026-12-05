// A planted driver: a raw fetch( in a comment is not a call.
export class DemoDriver {
  constructor(private readonly fetchFn: typeof fetch = globalThis.fetch) {}

  async charge(url: string): Promise<Response> {
    return this.fetchFn(url, { method: 'POST' });
  }
}
