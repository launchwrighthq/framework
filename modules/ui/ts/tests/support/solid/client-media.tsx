/** @jsxImportSource solid-js */
// The cases of the client navigation and media components. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { BottomNav, Carousel, ContentSwap, Image, PageIndicator, ScrollRow, ScrollToTop, TopBar } from '../../../src/solid/index.mts';
import { log } from '../cases.mts';

/** One button changes the key, the other one says that the content is ready. */
function Swap(): JSX.Element {
  const [state, setState] = createSignal({ key: 'a', ready: true });
  return (
    <>
      <button onClick={() => setState({ key: 'b', ready: false })}>change</button>
      <button onClick={() => setState({ key: 'b', ready: true })}>ready</button>
      <ContentSwap swapKey={state().key} ready={state().ready} placeholder={(px) => <i>wait {String(px)}</i>}>
        {(key) => <p>content {key}</p>}
      </ContentSwap>
    </>
  );
}

export const cases: Record<string, () => JSX.Element> = {
  nav: () => (
    <BottomNav
      label="Main"
      value="inbox"
      placement="static"
      onSelect={(id) => void log.push(id)}
      items={[
        { id: 'inbox', label: 'Inbox', icon: 'i', href: '/inbox', badge: 120, badgeLabel: '120 new messages' },
        { id: 'none', label: 'Files', icon: 'f', href: '/files', badge: 0 },
        { id: 'more', label: 'More', icon: 'm', badge: 'dot' },
      ]}
    />
  ),
  navFixed: () => <BottomNav label="Main" value={undefined} items={[]} />,
  bar: () => (
    <TopBar title={<h1>Library</h1>} end="Search" align="center">
      Second row
    </TopBar>
  ),
  barEmpty: () => <TopBar title="Library" placement="static" />,
  dots: () => <PageIndicator count={3} index={1} label="Photos" onSelect={(i) => void log.push(`page ${i}`)} />,
  marks: () => <PageIndicator count={3} index={1} />,
  timed: () => <PageIndicator count={3} index={1} look="bars" timer={{ ms: 4000, paused: true }} />,
  row: () => (
    <ScrollRow label="New" title={<h2>New</h2>} action={<a href="/all">View all</a>}>
      <p>One</p>
      <p>Two</p>
    </ScrollRow>
  ),
  rowBare: () => (
    <ScrollRow label="New" pager="none" snap="none">
      <p>One</p>
    </ScrollRow>
  ),
  top: () => <ScrollToTop after={100} />,
  topShown: () => <ScrollToTop visible label="Up" />,
  carousel: () => <Carousel label="Places" count={3} renderSlide={(i) => <p>Slide {i}</p>} onChange={(i) => void log.push(`slide ${i}`)} />,
  autoplay: () => <Carousel label="Places" count={3} autoplayMs={4000} indicator="bars" renderSlide={(i) => <p>Slide {i}</p>} />,
  single: () => <Carousel label="Places" count={1} autoplayMs={4000} renderSlide={() => <p>Only</p>} />,
  image: () => <Image src="/a.jpg" srcSet="/a-400.jpg 400w" sizes="50vw" alt="A lake" ratio="4 / 3" />,
  imageBlur: () => <Image src="/a.jpg" alt="A lake" fit="blur" />,
  imageAuto: () => <Image src="/a.jpg" alt="A lake" fit="auto" />,
  imageNone: () => <Image src={null} alt="A lake" />,
  swap: () => <Swap />,
};
