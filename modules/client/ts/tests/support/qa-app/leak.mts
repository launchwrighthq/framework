// The control entry of the bundle marker test: it ships the persona boot script on purpose.
import { qaBootScript } from '../../../src/index.mts';

document.head.append(qaBootScript('member'));
