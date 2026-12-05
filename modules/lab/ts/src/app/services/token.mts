/** The session token that the server puts in `<meta name="lab-token">` of the app page. Empty when the page has none. */
export function readLabToken(doc: Document): string {
  return doc.querySelector('meta[name="lab-token"]')?.getAttribute('content') ?? '';
}
