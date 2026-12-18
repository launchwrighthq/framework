/** @jsxImportSource solid-js */
// The phone shell around every screen: the app bar, the screen and the five-tab bar. The app is
// dark on every host, so the kit parts inside take the dark theme values.
import type { SolidPage } from '@launchwrighthq/client/solid';
import { useLocation } from '@solidjs/router';
import type { JSX } from 'solid-js';
import { TabBar } from './components/tab-bar.tsx';
import { TopBar } from './components/top-bar.tsx';
import { href, screenOf } from './screens.mts';
import './styles/media.css';

export default function Root(props: { children?: JSX.Element }) {
  const location = useLocation();
  return (
    <div class="media" data-theme="dark">
      <TopBar />
      <div class="media-screen">{props.children}</div>
      <TabBar current={screenOf(location.pathname)} />
    </div>
  );
}

export const notFound: SolidPage = () => (
  <main class="media-page media-message">
    <h1>This screen does not exist</h1>
    <a href={href('home')}>Go to Home</a>
  </main>
);

export const error: SolidPage = () => (
  <main class="media-page media-message">
    <h1>This screen did not load</h1>
    <a href={href('home')}>Go to Home</a>
  </main>
);
