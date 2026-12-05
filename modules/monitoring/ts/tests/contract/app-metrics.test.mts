import { runContract } from '@launchwrighthq/kernel/testing';
import { FakeAppMetrics, OtlpAppMetrics, VictoriaMetricsAppMetrics } from '../../src/index.mts';
import { appMetricsContract } from '../../src/testing/index.mts';

runContract(appMetricsContract(), () => new VictoriaMetricsAppMetrics());
runContract(appMetricsContract(), () => new OtlpAppMetrics());
runContract(appMetricsContract(), () => new FakeAppMetrics());
