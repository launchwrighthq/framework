import { Component, type ReactNode } from 'react';
import { SlotError } from './SlotError.tsx';

export interface SlotBoundaryProps {
  slot: string;
  children: ReactNode;
}

interface SlotBoundaryState {
  error: Error | null;
}

/** Shows a render failure of an extension in its slot, so the rest of the view keeps working. */
export class SlotBoundary extends Component<SlotBoundaryProps, SlotBoundaryState> {
  override state: SlotBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): SlotBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render(): ReactNode {
    if (this.state.error) return <SlotError slot={this.props.slot} message={this.state.error.message} />;
    return this.props.children;
  }
}
