// A planted browser client of a module with no drivers: the check does not scan it.
export async function load(url: string): Promise<Response> {
  return fetch(url);
}
