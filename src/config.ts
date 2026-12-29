import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseToc } from './toc.js';
import type { Toc } from './model.js';
export interface Config {
  stagingRoot: string; device: { pnpDeviceId: string; name: string; engineName: string };
  tools: { freacDirectory: string; discid: string; flac: string; metaflac: string; powershell: string };
  expectedToc: Toc; trackTimeoutMs: number; jobTimeoutMs: number;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected configuration object');
  return value as Record<string, unknown>;
}
function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}
function absolute(value: unknown, label: string): string {
  const text = string(value, label);
  if (!path.isAbsolute(text) || /^(?:\\\\|\/\/)/.test(text)) throw new Error(`${label} must be an absolute local path`);
  return text;
}
function deadline(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || Number(value) < 100 || Number(value) > 7_200_000) throw new Error('Invalid deadline');
  return Number(value);
}
export async function readConfig(file: string): Promise<Config> {
  const input = object(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) as unknown);
  const device = object(input.device), tools = object(input.tools);
  const expectedText = input.expectedTocText;
  if (typeof expectedText !== 'string' || !expectedText || expectedText.includes('\0')) throw new Error('Invalid expectedTocText');
  const tool = (name: string): string => absolute(tools[name], `tools.${name}`);
  return {
    stagingRoot: absolute(input.stagingRoot, 'stagingRoot'),
    device: { pnpDeviceId: string(device.pnpDeviceId, 'device.pnpDeviceId'),
      name: string(device.name, 'device.name'), engineName: string(device.engineName, 'device.engineName') },
    tools: { freacDirectory: tool('freacDirectory'), discid: tool('discid'), flac: tool('flac'), metaflac: tool('metaflac'),
      powershell: tools.powershell === undefined
        ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : tool('powershell') },
    expectedToc: parseToc(expectedText), trackTimeoutMs: deadline(input.trackTimeoutMs, 600_000),
    jobTimeoutMs: deadline(input.jobTimeoutMs, 7_200_000),
  };
}
