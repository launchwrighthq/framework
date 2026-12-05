import { createSignal } from 'solid-js';

export function App() {
  const [count, setCount] = createSignal(0);
  return <button onClick={() => setCount(count() + 1)}>solid count {count()}</button>;
}
