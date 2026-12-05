export const ssr = false;

export function fallback() {
  return <p style={{ height: 40 }}>Loading</p>;
}

export default function Later() {
  return <p style={{ height: 40 }}>Rendered in the browser</p>;
}
