import { type ReactNode, useEffect } from 'react';
import './root.css';

export default function Root({ children }: { children?: ReactNode }) {
  // An effect runs only once hydration commits, so the parity check sees a finished hydration.
  useEffect(() => {
    performance.mark('lw:hydrated');
  }, []);
  return (
    <div className="shell">
      <nav>
        <a href="/">Home</a>
        <a href="/items/1">Item 1</a>
        <a href="/later">Later</a>
      </nav>
      <main>{children}</main>
    </div>
  );
}

export function notFound() {
  return <h1>Nothing here</h1>;
}
