/** @jsxImportSource react */
// The playground pages written in React, for the React SSR and hydration check (the web
// client renders on the server and hydrates for Solid and for React). The page names match the
// route table of apps/api/src/routes.mts.
import { loader, type PageModule, type PageProps, type ReactPage } from '@launchwrighthq/client/react';
import { useState } from 'react';

export const load = loader(async ({ locale }) => ({ locale, items: ['alpha', 'beta'] }));

export function Home(props: PageProps<typeof load>) {
  const [count, setCount] = useState(0);
  return (
    <main>
      <h1>Playground in React</h1>
      <p>{props.data.locale}</p>
      <ul>
        {props.data.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <button type="button" onClick={() => setCount(count + 1)}>
        Clicked {count}
      </button>
    </main>
  );
}

const plain = (component: ReactPage): PageModule<ReactPage> => ({ default: component });

export const reactPages: Record<string, PageModule<ReactPage>> = {
  home: { default: Home as ReactPage, load },
  discover: plain(() => <h1>Discover</h1>),
  profile: plain(() => <h1>Profile</h1>),
};
