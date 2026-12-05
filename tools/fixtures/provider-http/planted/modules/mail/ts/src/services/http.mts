// A planted service that hands its call to a kernel function: no direct call.
export async function send(providerCall: (url: string) => Promise<unknown>, url: string): Promise<unknown> {
  return providerCall(url);
}
