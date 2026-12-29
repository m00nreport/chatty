/**
 * The permission mode the CLI says it is in, while the phone can change it.
 *
 * Under Remote Control the phone switches modes in the CLI directly, so the
 * panel learns of it only from the `permissionMode` an `init` or `status`
 * frame reports. It follows what the phone chose, except "Allow everything",
 * which can only be turned on at the machine itself and is put back.
 *
 * Asked only while Remote is on, and never while a switch made here is still
 * on its way: a turn that began before it reports the mode it began in.
 */
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { PERMISSION_OPTIONS, permissionChange, permissionValue } from '../permissionChoice';
import type { PermissionChoice, SessionSettings } from '../types';

type ModeFields = Pick<SessionSettings, 'permissionMode' | 'planFirst'>;

export type ModeAnswer = { follow: ModeFields } | { refuse: true } | undefined;

/** The mode a frame reports, when it reports one. */
export function reportedMode(message: SDKMessage): unknown {
  return message.type === 'system' && (message.subtype === 'init' || message.subtype === 'status')
    ? (message as { permissionMode?: unknown }).permissionMode
    : undefined;
}

export function answerReportedMode(settings: ModeFields, reported: unknown): ModeAnswer {
  if (typeof reported !== 'string' || reported === permissionValue(settings)) {
    return undefined;
  }
  if (reported === 'bypassPermissions') {
    return { refuse: true };
  }
  const current = { permissionMode: settings.permissionMode, planFirst: settings.planFirst };
  // Exactly what picking that option in the panel would store, so a mode the
  // phone chose lands the way the same choice made here does.
  if ((PERMISSION_OPTIONS as readonly string[]).includes(reported)) {
    return { follow: { ...current, ...permissionChange(reported as PermissionChoice) } };
  }
  // One of the CLI's own modes the panel has no choice for. Nothing to show,
  // except that a plan the panel thought it was in has been left.
  return settings.planFirst ? { follow: { ...current, planFirst: false } } : undefined;
}
