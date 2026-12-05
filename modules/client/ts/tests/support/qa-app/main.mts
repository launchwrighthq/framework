// A Mini App entry that imports the client core and the Solid adapter, as a project entry does.
import { createApiClient, startMiniApp } from '../../../src/index.mts';
import { hydratePage } from '../../../src/solid/index.mts';

const api = createApiClient({ create: () => ({}) });
startMiniApp();
void hydratePage({ pages: {}, api });
