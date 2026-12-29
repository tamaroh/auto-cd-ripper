import { expect, test, vi } from 'vitest';
import { SingleDriveBinding, supportedCimName, supportedEngineName, type BindingPorts } from '../src/binding.js';
import { guardedRip } from '../src/native.js';
import { StopControl } from '../src/model.js';
import type { ProcessRunner } from '../src/process.js';
import { config, normalProcess, temp, toc } from './helpers.js';

async function setup() {
  const root = await temp(), cfg = config(root);
  cfg.device = { pnpDeviceId: 'PINNED-DW316', name: supportedCimName, engineName: supportedEngineName };
  const state = { devices: [{ pnpDeviceId: cfg.device.pnpDeviceId, name: cfg.device.name, drive: 'F:', mediaLoaded: true }],
    inventory: `0 1:0:0 ${supportedEngineName}`, toc };
  const device = { ...state.devices[0]! };
  const ports: BindingPorts = { devices: vi.fn(async () => state.devices.map(d => ({ ...d }))),
    toc: vi.fn(async () => state.toc), inventory: vi.fn(async () => state.inventory) };
  const binding = new SingleDriveBinding(cfg, ports), signal = new AbortController().signal;
  const run = vi.fn<ProcessRunner>(async () => ({ ...normalProcess, stdout: 'Processing file: Audio CD 0 - Track 1...done.' }));
  const rip = guardedRip(cfg, root, binding, async () => {}, { run });
  return { root, cfg, state, device, ports, binding, signal, run, rip };
}
test('fresh TOC device and the actual engine argument share the one-drive binding evidence', async () => {
  const s = await setup(); await s.binding.establish(s.device, s.signal);
  const result = await s.rip(toc.tracks[0]!, s.device, s.root, s.signal, () => true);
  expect(s.run.mock.calls[0]![0].args).toContain('--drive=1:0:0');
  expect(result.bindingEvidence).toEqual({ device: s.device, enginePath: '1:0:0', toc });
  expect(s.ports.inventory).toHaveBeenCalledTimes(2); // Initial plus this track; no cached target is used for spawning.
});
test.each(['wrong-model', 'second-cim', 'second-engine', 'malformed-row'])('initial %s is not a proven correspondence', async mode => {
  const s = await setup();
  if (mode === 'wrong-model') { s.cfg.device.name = 'OTHER DVD'; s.state.devices[0]!.name = 'OTHER DVD'; s.device.name = 'OTHER DVD'; }
  if (mode === 'second-cim') s.state.devices.push({ ...s.device, pnpDeviceId: 'SECOND' });
  if (mode === 'second-engine') s.state.inventory += '\n1 2:0:0 Other drive';
  if (mode === 'malformed-row') s.state.inventory += '\n1 invalid Other drive';
  await expect(s.binding.establish(s.device, s.signal)).rejects.toThrow();
  expect(s.run).not.toHaveBeenCalled();
});
test.each(['path', 'pnp', 'letter', 'second-drive', 'toc'])('fresh %s change before a later track prevents its rip spawn', async mode => {
  const s = await setup(); await s.binding.establish(s.device, s.signal);
  await s.rip(toc.tracks[0]!, s.device, s.root, s.signal, () => true);
  expect(s.run).toHaveBeenCalledTimes(1);
  if (mode === 'path') s.state.inventory = `0 2:0:0 ${supportedEngineName}`;
  if (mode === 'pnp') s.state.devices[0]!.pnpDeviceId = 'REPLACEMENT-SAME-MODEL';
  if (mode === 'letter') s.state.devices[0]!.drive = 'G:';
  if (mode === 'second-drive') s.state.devices.push({ ...s.device, pnpDeviceId: 'SECOND' });
  if (mode === 'toc') s.state.toc = { ...toc, leadout: 999 };
  await expect(s.rip({ ...toc.tracks[0]!, number: 2 }, s.device, s.root, s.signal, () => true)).rejects.toThrow();
  expect(s.run).toHaveBeenCalledTimes(1);
});
test('change while engine inventory is in flight fails the second CIM confirmation', async () => {
  const s = await setup(); await s.binding.establish(s.device, s.signal);
  s.ports.inventory = async () => { s.state.devices[0]!.pnpDeviceId = 'NEW'; return s.state.inventory; };
  await expect(s.rip(toc.tracks[0]!, s.device, s.root, s.signal, () => true)).rejects.toThrow('changed during binding');
  expect(s.run).not.toHaveBeenCalled();
});
test('stop during asynchronous native guard does not reach the actual rip runner', async () => {
  const s = await setup(); await s.binding.establish(s.device, s.signal); const stop = new StopControl();
  s.ports.inventory = async () => { stop.requestBoundary(); return s.state.inventory; };
  const result = await s.rip(toc.tracks[0]!, s.device, s.root, s.signal, () => !stop.requested);
  expect(result.processState).toBe('not-started'); expect(s.run).not.toHaveBeenCalled();
});
