// `POST /__qa/clock {shift}`: moves the kernel CLOCK of the QA API, so a time-bound
// state is reachable. `{shift: "reset"}` puts it back. The provider binds the shift clock.
import { CLOCK } from '@launchwrighthq/kernel';
import { isCodedError } from '@launchwrighthq/qa-engine';
import { parseShift, ShiftClock } from '@launchwrighthq/qa-engine/world';
import { type HandlerArgs, loadHttp } from '../services/peers.mts';

export interface QaClockBody {
  now: string;
  offsetMs: number;
}

export async function moveClock({ ctx, input }: HandlerArgs<{ shift?: unknown }>): Promise<QaClockBody> {
  const { HttpError } = await loadHttp();
  const clock = ctx.get(CLOCK);
  if (!(clock instanceof ShiftClock)) throw new HttpError(409, 'qa.clock.fixed', 'The CLOCK of this app is not the QA shift clock. Mount /__qa/* with config qa.routes on.');
  const shift = input?.shift;
  if (shift === 'reset') clock.reset();
  else {
    try {
      clock.shift(parseShift(shift));
    } catch (cause) {
      // parseShift throws the LaunchwrightError of the library's vendored kernel, so `instanceof`
      // of the framework class is false for it.
      if (isCodedError(cause)) throw new HttpError(400, cause.code, cause.message, { cause });
      throw cause;
    }
  }
  return { now: clock.date().toISOString(), offsetMs: clock.offsetMs };
}
