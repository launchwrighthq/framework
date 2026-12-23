/** @jsxImportSource react */
// The cases of the host platform, the skins, the shapes, the drag and the context menu. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { BackButton, Badge, Button, Dialog, FullScreen, FullScreenBody, FullScreenFooter, KitProvider, Menu, Sheet, SheetBody, type SheetProps, Toggle } from '../../../src/react/index.mts';
import { log } from '../cases.mts';
import { host } from '../host.mts';

const idle = (): void => undefined;

/** A sheet that its parent closes, with a button that opens it. */
function OpenSheet(props: Partial<SheetProps>): ReactNode {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button id="opener" onClick={() => setOpen(true)}>
        Open
      </button>
      <Sheet
        title="Filters"
        {...props}
        open={open}
        onClose={() => {
          log.push('close');
          setOpen(false);
        }}
      >
        <SheetBody>
          <p id="text">Text</p>
        </SheetBody>
      </Sheet>
    </>
  );
}

const MENU = [
  { id: 'copy', label: 'Copy', onSelect: () => void log.push('copy') },
  { id: 'delete', label: 'Delete', onSelect: () => void log.push('delete') },
];

export const cases: Record<string, () => ReactNode> = {
  skins: () => (
    <>
      <Button skin="glow">Play</Button>
      <Badge skin="glow">New</Badge>
    </>
  ),
  shapes: () => (
    <>
      <Button shape="icon" size="lg" aria-label="More" />
      <Button shape="circle" aria-label="Add" />
      <Button fullWidth>Continue</Button>
    </>
  ),
  dot: () => (
    <Badge dot tone="error">
      3 new
    </Badge>
  ),
  plainDot: () => <Badge dot />,
  haptics: () => (
    <KitProvider platform={host.current.platform}>
      <Button className="felt" haptic onClick={() => log.push('felt')}>
        Save
      </Button>
      <Button className="still" onClick={() => log.push('still')}>
        Cancel
      </Button>
      <Button className="off" haptic disabled>
        Off
      </Button>
      <Toggle label="Sound" haptic />
    </KitProvider>
  ),
  noHost: () => (
    <Button className="felt" haptic onClick={() => log.push('felt')}>
      Save
    </Button>
  ),
  hostSheet: () => (
    <KitProvider platform={host.current.platform}>
      <BackButton onBack={() => log.push('page back')} />
      <OpenSheet />
    </KitProvider>
  ),
  hostSteps: () => (
    <KitProvider platform={host.current.platform}>
      <OpenSheet onBack={() => log.push('step back')} />
    </KitProvider>
  ),
  innerProvider: () => (
    <KitProvider platform={host.current.platform}>
      <KitProvider text={{ back: 'Zurueck' }}>
        <BackButton look="disc" onBack={() => log.push('page back')} />
      </KitProvider>
    </KitProvider>
  ),
  backButton: () => <BackButton onBack={idle} />,
  drag: () => <OpenSheet side="bottom" drag />,
  noDrag: () => <OpenSheet side="bottom" />,
  dragRight: () => <OpenSheet side="right" drag />,
  centred: () => <Sheet open centred drag size="lg" title="Plan" onClose={idle} ground={<i id="art" />} />,
  fullScreen: () => (
    <FullScreen open titleHidden drag title="Welcome" ground={<i id="art" />} onBack={idle} onClose={idle}>
      <FullScreenBody>Text</FullScreenBody>
      <FullScreenFooter>Actions</FullScreenFooter>
    </FullScreen>
  ),
  dialog: () => <Dialog open title="Plain" onClose={idle} />,
  contextMenu: () => (
    <>
      <button id="before">Before</button>
      <Menu label="Row actions" items={MENU}>
        <p id="area">Invoice 7</p>
      </Menu>
    </>
  ),
};
