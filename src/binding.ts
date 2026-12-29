import type { Config } from './config.js';
import type { Device, Toc } from './model.js';
import { sameToc } from './toc.js';
export const supportedCimName = 'Dell DVD+/-RW DW316 USB Device';
export const supportedEngineName = 'Dell DVD+/-RW DW316';
export function selectEnginePath(stdout: string, expectedName: string): string {
  if (expectedName !== supportedEngineName || /\b(?:error|warning|fallback)\b/i.test(stdout)) throw new Error('Unsupported/uncertain engine inventory');
  const data = stdout.split(/\r?\n/).filter(line => /^\s*\d+\s/.test(line));
  const rows = data.map(line => /^\s*(\d+)\s+(\d+:\d+:\d+)\s+([^\r\n]+)$/.exec(line));
  if (rows.length !== 1 || !rows[0] || rows[0][1] !== '0' || rows[0][3]!.trim() !== expectedName)
    throw new Error('MVP requires exactly one optical drive and a unique confirmed DW316 mapping');
  return rows[0][2]!;
}
export interface BindingPorts {
  devices(signal: AbortSignal): Promise<Device[]>;
  toc(device: Device, signal: AbortSignal, label: string): Promise<Toc>;
  inventory(signal: AbortSignal, label: string): Promise<string>;
}
export interface BindingEvidence { device: Device; enginePath: string; toc: Toc }
function identical(a: Device, b: Device): boolean {
  return a.pnpDeviceId === b.pnpDeviceId && a.name === b.name && a.drive === b.drive && a.mediaLoaded === b.mediaLoaded;
}
/** Conservative one-drive bridge; no claim of an atomic PNP/engine hardware handle. */
export class SingleDriveBinding {
  private baseline: BindingEvidence | undefined;
  constructor(private readonly config: Config, private readonly ports: BindingPorts) {}
  private async collect(fromToc: Device, signal: AbortSignal, label: string): Promise<BindingEvidence> {
    const devices = await this.ports.devices(signal);
    const d = devices[0];
    if (devices.length !== 1 || !d || d.name !== supportedCimName || this.config.device.name !== supportedCimName ||
        this.config.device.engineName !== supportedEngineName || d.pnpDeviceId !== this.config.device.pnpDeviceId ||
        !d.mediaLoaded || !/^[A-Z]:$/i.test(d.drive) || !identical(d, fromToc))
      throw new Error('CIM/TOC device is not the unique confirmed DW316');
    const toc = await this.ports.toc(d, signal, label + '-toc');
    if (!sameToc(toc, this.config.expectedToc)) throw new Error('Binding TOC differs from approved disc');
    const enginePath = selectEnginePath(await this.ports.inventory(signal, label + '-inventory'), this.config.device.engineName);
    const after = await this.ports.devices(signal);
    if (after.length !== 1 || !after[0] || !identical(after[0], d)) throw new Error('Optical device changed during binding');
    return { device: { ...d }, enginePath, toc };
  }
  async establish(device: Device, signal: AbortSignal): Promise<BindingEvidence> {
    const evidence = await this.collect(device, signal, 'binding-initial');
    this.baseline = Object.freeze({ device: Object.freeze({ ...evidence.device }), enginePath: evidence.enginePath, toc: evidence.toc });
    return evidence;
  }
  async recheck(device: Device, signal: AbortSignal, label: string): Promise<BindingEvidence> {
    if (!this.baseline || !identical(this.baseline.device, device)) throw new Error('Device differs from initial binding');
    const fresh = await this.collect(device, signal, label);
    if (!identical(fresh.device, this.baseline.device) || fresh.enginePath !== this.baseline.enginePath)
      throw new Error('Engine/device enumeration changed; no rip spawn');
    return fresh;
  }
}
