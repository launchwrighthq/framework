/** @jsxImportSource solid-js */
import { For, Show, type JSX } from 'solid-js';
import { Avatar } from './avatar.tsx';
import { cx, useKitClass } from './context.tsx';
import { CopyButton } from './copy-button.tsx';
import '../../services/kit-css/detail-head.css';

/** One named fact of a `DetailHead`. */
export interface DetailFact {
  label: string;
  value: JSX.Element;
  /** The text that a copy button after the value copies. */
  copy?: string | undefined;
  /** The name of the copy button. Default `Copy <label>`. */
  copyLabel?: string | undefined;
}

export interface DetailHeadProps {
  title: string;
  /** The picture of the record. Without it the avatar shows the initials of the title. */
  src?: string | undefined;
  /** Badges under the title. */
  beside?: JSX.Element;
  /** A control at the end of the head, such as a menu. */
  action?: JSX.Element;
  facts?: readonly DetailFact[] | undefined;
  class?: string | undefined;
}

/** The head of one record: an avatar, the name with its badges, an action, then short facts. */
export function DetailHead(props: DetailHeadProps): JSX.Element {
  const k = useKitClass('detail-head');
  return (
    <div class={cx(k('root'), props.class)}>
      <Avatar name={props.title} size="lg" {...(props.src === undefined ? {} : { src: props.src })} />
      <div class={k('titles')}>
        <h2 class={k('title')}>{props.title}</h2>
        <Show when={props.beside}>
          <div class={k('beside')}>{props.beside}</div>
        </Show>
      </div>
      <Show when={props.action}>
        <div class={k('action')}>{props.action}</div>
      </Show>
      <Show when={props.facts}>
        <dl class={k('facts')}>
          <For each={props.facts}>
            {(fact) => (
              <div class={k('fact')}>
                <dt>{fact.label}</dt>
                <dd>
                  <span class={k('value', fact.copy !== undefined && 'copy')}>{fact.value}</span>
                  <Show when={fact.copy !== undefined}>
                    <CopyButton text={fact.copy ?? ''} label={fact.copyLabel ?? `Copy ${fact.label}`} />
                  </Show>
                </dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
    </div>
  );
}
