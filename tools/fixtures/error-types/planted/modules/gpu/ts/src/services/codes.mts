// Planted gpu source of the error-types guard: one code without the gpu. prefix.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export const wrong = (): LaunchwrightError => new LaunchwrightError('dev.fleet.plan', 'wrong prefix');
export const right = (): LaunchwrightError => new LaunchwrightError('gpu.fleet.plan', 'right prefix');
