import type { HandlerArgs } from '@launchwrighthq/http';
import type { Actor } from '@launchwrighthq/kernel';
import { server, type ServerAction } from '../http/server.mts';
import { store, type StoreAction } from '../http/store.mts';
import { relayOperations } from './after-sale.mts';
import type { Runtime } from './common.mts';
import { command, type RelayCommand } from './operator.mts';
import { prepare, link, type RelayRequest } from './checkout.mts';
import type { Selection } from './registry.mts';
import { processRelay } from './worker.mts';

export type { RelayCommand };

export class PaymentRelay {
  constructor(private readonly rt: Runtime) {}
  bind() {
    for (const alias of Object.keys(this.rt.cfg.connections)) {
      this.rt.payments.registerRelay(alias, relayOperations(this.rt, alias));
    }
  }
  async prepare(input: RelayRequest, scope: Selection = {}) {
    const row = await prepare(this.rt, input, scope);
    return { checkoutId: row.id, action: link(this.rt, row, 'checkout'), reviewUrl: link(this.rt, row, 'review'), expires: row.expires };
  }
  command(actor: Actor, input: RelayCommand) {
    return command(this.rt, actor, input);
  }
  process() {
    return processRelay(this.rt);
  }
  handle(action: ServerAction | StoreAction, args: HandlerArgs) {
    switch (action) {
      case 'read':
      case 'register':
      case 'intents':
      case 'checkouts':
      case 'refunds':
      case 'cancel':
        return server(this.rt, action, args);
      default:
        return store(this.rt, action, args.ctx);
    }
  }
}
