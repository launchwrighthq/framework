import { describe, expect, it } from 'vitest';
import { devEnvironment, localGpu, machineName, parseNvidiaSmi, requireLocalGpu } from '../../../src/services/fleet-host.mts';
import { NO_GPU, TWO_GPUS } from '../../support/host.mts';

describe('machineName', () => {
  it('keeps lower-case letters, digits and dashes of the host name', () => {
    expect([machineName('Build_Box#7'), machineName('__'), machineName('a'.repeat(50))]).toEqual(['build-box-7', 'machine', 'a'.repeat(36)]);
  });
});

describe('devEnvironment', () => {
  it('names the environment dev-<machine>', () => {
    expect(devEnvironment('Test.Box')).toBe('dev-test-box');
  });
});

describe('parseNvidiaSmi', () => {
  it('counts the GPUs and takes the VRAM of the smallest one in GB', () => {
    expect(parseNvidiaSmi('NVIDIA A100 80GB PCIe, 81920\nNVIDIA A100 40GB PCIe, 40960\n', 'box')).toEqual({ name: 'box', vramGb: 42, gpuCount: 2, gpuName: 'NVIDIA A100 80GB PCIe' });
  });

  it('gives undefined for output without a GPU line', () => {
    expect(parseNvidiaSmi('No devices were found\n', 'box')).toBeUndefined();
  });
});

describe('localGpu', () => {
  it('gives the host of a machine with a GPU and the nvidia runtime', async () => {
    expect(await localGpu(TWO_GPUS)).toEqual({ host: { name: 'test-box', vramGb: 25, gpuCount: 2, gpuName: 'NVIDIA A10' } });
  });

  it('names the check that failed', async () => {
    expect(await localGpu(NO_GPU)).toEqual({ failed: 'nvidia-smi failed: spawn nvidia-smi ENOENT' });
    expect(await localGpu({ ...TWO_GPUS, dockerRuntimes: async () => ['runc'] })).toEqual({ failed: 'Docker has no nvidia runtime (runtimes: runc); install the NVIDIA Container Toolkit' });
  });
});

describe('requireLocalGpu', () => {
  it('fails with dev.fleet.gpu without a GPU', async () => {
    await expect(requireLocalGpu(NO_GPU)).rejects.toMatchObject({ code: 'dev.fleet.gpu', context: { check: 'nvidia-smi failed: spawn nvidia-smi ENOENT' } });
  });
});
