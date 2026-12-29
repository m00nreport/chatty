/**
 * Remote Control, hosted by the CLI under its own login.
 *
 * The CLI makes every request to claude.ai: this extension never holds the
 * user's Claude credentials, which is Anthropic's rule for a third party
 * (https://code.claude.com/docs/en/legal-and-compliance). The SDK's
 * `enableRemoteControl` sends the CLI a `remote_control` control request and
 * the CLI registers the session, answers the phone and settles its
 * permissions itself. Measured with the owner on the phone on 2026-10-13
 * (`scripts/probe-cli-remote-control.mjs --live`): a phone prompt runs, a
 * permission answered there aborts the panel's own ask 3.4s later, Stop and a
 * model switch both land.
 *
 * What is left here is small: when to ask, under what name, what the button
 * says, and asking again when the CLI is replaced - a window reload, a tab
 * moved to another conversation and a crashed process each start a new one,
 * and the claude.ai session follows by being reattached to by id.
 */

export type RemoteStatus = {
  state: 'off' | 'connecting' | 'connected' | 'error';
  /** The cse_ id, once there is one. What a reload reattaches to. */
  sessionId?: string;
  /**
   * What this session is CALLED on claude.ai, which is the tab's own name.
   *
   * The tooltip used to read "On claude.ai as cse_01ExampleSession",
   * reported 2026-08-30 as nonsense - and it was: the phone lists the session
   * under its title, so the id names nothing the reader can match to anything
   * they can see. Filled in by the panel when it posts the status, since the
   * title is the panel's.
   */
  title?: string;
  /** Why it is not connected. Shown as written, so keep it a sentence. */
  message?: string;
};

/** What `enableRemoteControl` answers. Only the field this reads. */
type EnableAnswer = { bridge_session_id?: unknown } | undefined;

type RemoteHost = {
  enableRemoteControl(
    enabled: boolean,
    name?: string,
    options?: { reattachSessionId?: string }
  ): Promise<EnableAnswer>;
};

/**
 * The query, when the SDK on this machine can ask the CLI to host it.
 *
 * Structural rather than typed: a live query has the method and `sdk.d.ts`
 * does not declare it, so no type vouches for it.
 */
function hostOf(query: unknown): RemoteHost | undefined {
  return typeof query === 'object' &&
    query !== null &&
    typeof (query as { enableRemoteControl?: unknown }).enableRemoteControl === 'function'
    ? (query as RemoteHost)
    : undefined;
}

/** The id a status carries, when there is one to carry. */
const withId = (sessionId: string | undefined) => (sessionId ? { sessionId } : {});

export const REMOTE_STOPPED_MESSAGE =
  'Claude Code stopped, so this session cannot be reached from claude.ai. Send a message here to bring it back.';

export const REMOTE_UNSUPPORTED_MESSAGE =
  'This version of Claude Code cannot open a session on claude.ai. Update Claude Code to use Remote.';

export class RemoteControl {
  constructor(private readonly onStatus: (status: RemoteStatus) => void) {}

  private status: RemoteStatus = { state: 'off' };
  /** The switch, and the name and session it was switched on with. */
  private wanted: { name: string; reattach?: string } | undefined;
  /** The live CLI, or `null` for one that cannot host it. */
  private host: RemoteHost | null | undefined;
  /**
   * Which attempt is the current one. An enable is a round trip and the switch
   * is one click, so a connect that lands after an off has to find out it was
   * overtaken - otherwise the CLI stays on claude.ai while the button says off.
   */
  private generation = 0;

  get current(): RemoteStatus {
    return { ...this.status };
  }

  /**
   * Whether the CLI has said anything about the connection since the current
   * enable was sent. Its word outranks the answer to that request.
   */
  private heard = false;

  private setStatus(next: RemoteStatus): void {
    // A flaky network repeats `reconnecting`; each copy would be a post and a
    // redraw that change nothing.
    const { state, sessionId, message } = this.status;
    if (next.state === state && next.sessionId === sessionId && next.message === message) {
      return;
    }
    this.status = next;
    this.onStatus(this.current);
  }

  /** On, and waiting for a CLI to host it - in the session it had, if any. */
  private waiting(): RemoteStatus {
    return { state: 'connecting', ...withId(this.wanted?.reattach) };
  }

  /** A CLI is running. Ask it to host the session if the switch is on. */
  async attach(query: unknown): Promise<void> {
    this.host = hostOf(query) ?? null;
    if (this.wanted) {
      await this.enable();
    }
  }

  /**
   * The CLI is gone. A switch that is on waits for the next one.
   *
   * `ended` is a CLI that stopped on its own, as opposed to one this side
   * replaced. Nothing starts another until a message is sent here, so
   * "connecting" would be a promise with nothing behind it - and the phone
   * cannot reach a session with no CLI, which is worth saying in so many words.
   */
  detach(ended = false): void {
    this.host = undefined;
    this.generation += 1;
    if (!this.wanted) {
      return;
    }
    this.setStatus(
      ended
        ? { state: 'error', ...withId(this.wanted.reattach), message: REMOTE_STOPPED_MESSAGE }
        : this.waiting()
    );
  }

  isOn(): boolean {
    return this.wanted !== undefined;
  }

  async turnOn(name: string, resume?: string): Promise<void> {
    // Already on its way or there: a second ask would open a second session,
    // and drop the id the next CLI is meant to come back to. A webview reload
    // asks again through the `remoteAtStartup` setting, which is how this
    // was found. From an error it is a retry, into the session it had.
    if (this.wanted && (this.status.state === 'connected' || this.status.state === 'connecting')) {
      return;
    }
    const reattach = resume ?? this.wanted?.reattach;
    this.wanted = { name, ...(reattach ? { reattach } : {}) };
    this.setStatus(this.waiting());
    await this.enable();
  }

  async turnOff(): Promise<void> {
    const wasOn = this.wanted !== undefined;
    this.wanted = undefined;
    this.generation += 1;
    if (wasOn && this.host) {
      await this.disable(this.host);
      // Switched back on while the CLI was answering: that ask owns the status.
      if (this.wanted) {
        return;
      }
    }
    this.setStatus({ state: 'off' });
  }

  /** The CLI's own word on the connection, which outranks anything assumed here. */
  noteFrame(message: unknown): void {
    const frame = message as { type?: unknown; subtype?: unknown; state?: unknown; detail?: unknown };
    if (frame.type !== 'system' || frame.subtype !== 'bridge_state' || !this.wanted) {
      return;
    }
    const keep = withId(this.status.sessionId);
    this.heard = true;
    if (frame.state === 'connected') {
      this.setStatus({ state: 'connected', ...keep });
    } else if (frame.state === 'failed' || frame.state === 'policy_disabled') {
      this.setStatus({
        state: 'error',
        ...keep,
        message:
          typeof frame.detail === 'string' && frame.detail
            ? frame.detail
            : 'The session on claude.ai could not be reached.',
      });
    } else if (frame.state === 'reconnecting' || frame.state === 'disconnected') {
      this.setStatus({ state: 'connecting', ...keep });
    }
  }

  private async enable(): Promise<void> {
    const wanted = this.wanted;
    const host = this.host;
    if (!wanted || host === undefined) {
      return;
    }
    if (host === null) {
      this.setStatus({ state: 'error', message: REMOTE_UNSUPPORTED_MESSAGE });
      return;
    }
    const generation = ++this.generation;
    this.heard = false;
    this.setStatus(this.waiting());
    let answer: EnableAnswer;
    try {
      answer = wanted.reattach
        ? await host.enableRemoteControl(true, wanted.name, { reattachSessionId: wanted.reattach })
        : await host.enableRemoteControl(true, wanted.name);
    } catch (error) {
      if (generation === this.generation) {
        this.setStatus({ state: 'error', message: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    if (generation !== this.generation) {
      // Overtaken. If the switch went off meanwhile, the CLI just turned it on
      // anyway, and nothing else will ever turn it off again.
      if (!this.wanted) {
        await this.disable(host);
      }
      return;
    }
    const sessionId = typeof answer?.bridge_session_id === 'string' ? answer.bridge_session_id : undefined;
    if (sessionId) {
      // So the NEXT CLI comes back to this session rather than opening another.
      wanted.reattach = sessionId;
    }
    // The CLI already said how the connection stands while this was in
    // flight - failed, reconnecting, or connected - and its word outranks the
    // answer to the request that preceded it. The answer adds only the id.
    this.setStatus(
      this.heard ? { ...this.status, ...withId(sessionId) } : { state: 'connected', ...withId(sessionId) }
    );
  }

  private async disable(host: RemoteHost): Promise<void> {
    try {
      await host.enableRemoteControl(false);
    } catch {
      // A CLI already on its way out cannot be turned off and does not need to be.
    }
  }
}
