// Every driver of `partners.pixel` runs the contract suite: the fake on its script, each real
// driver on recorded HTTP of its vendor, on a clock five minutes after the contract events.
import { fakeClock, runContract } from '@launchwrighthq/kernel/testing';
import { recordedFetch } from '@launchwrighthq/testing';
import { FakePixel } from '../../src/drivers/pixel/fake.mts';
import { Ga4MeasurementPixel } from '../../src/drivers/pixel/ga4-measurement.mts';
import { GoogleDataManagerPixel } from '../../src/drivers/pixel/google-data-manager.mts';
import { MetaCapiPixel } from '../../src/drivers/pixel/meta-capi.mts';
import { TiktokEventsPixel } from '../../src/drivers/pixel/tiktok-events.mts';
import { pixelContract, pixelSubject } from '../../src/testing/pixel.mts';

const deps = (file: string) => ({ fetch: recordedFetch(`fixtures/http/pixel/${file}.json`), clock: fakeClock('2026-12-01T12:05:00Z') });
const google = { customerId: '1234567890', loginId: null, tagId: null, measurementId: 'G-ABC1234' };

runContract(pixelContract, () => {
  const fake = new FakePixel().answerFor('evt-busy', { status: 429, retryAfterMs: 30_000 }).answerFor('evt-bad', { status: 400 });
  return pixelSubject(fake, { settings: {}, credential: 'fake-token', vendorEvent: 'Purchase' });
});

runContract(pixelContract, () =>
  pixelSubject(new MetaCapiPixel(deps('meta-capi')), { settings: { pixelId: '123456789012345', testCode: null }, credential: 'meta-token-1', vendorEvent: 'Purchase' }),
);

runContract(pixelContract, () =>
  pixelSubject(new TiktokEventsPixel(deps('tiktok-events')), { settings: { pixelCode: 'CABCDEFGHIJ123', testCode: null }, credential: 'tiktok-token-1', vendorEvent: 'CompletePayment' }),
);

runContract(pixelContract, () =>
  pixelSubject(new GoogleDataManagerPixel({ ...deps('google-data-manager'), accessToken: () => Promise.resolve('ya29.contract') }), {
    settings: { ...google, measurementId: null },
    credential: null,
    vendorEvent: '987654321',
  }),
);

runContract(pixelContract, () => pixelSubject(new Ga4MeasurementPixel(deps('ga4-measurement')), { settings: { ...google, customerId: null }, credential: 'ga-secret-1', vendorEvent: 'purchase' }));
