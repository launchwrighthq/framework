/** @jsxImportSource solid-js */
// The Mini App page of the reader. The server never sees the reader (Telegram keeps `initData` in
// the URL hash), so the server and the hydration render the pending line, and the name follows
// the `initData` exchange. Both lines take one fixed height, so the page does not move.
import { SessionGate, useMiniApp } from '@launchwrighthq/client/solid';

const LINE = 'display:block;min-height:1.5rem;margin:0';

function ReaderName() {
  const mini = useMiniApp();
  return (
    <p data-reader style={LINE}>
      Signed in as {mini?.platform.launchUser()?.firstName ?? 'a Telegram reader'}
    </p>
  );
}

export default function Reader() {
  return (
    <main>
      <h1>Playground Mini App</h1>
      <SessionGate
        pending={
          <p data-reader-pending style={LINE}>
            Signing in
          </p>
        }
      >
        <ReaderName />
      </SessionGate>
    </main>
  );
}
