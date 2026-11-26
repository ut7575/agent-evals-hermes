import type { AgentEvent } from './agent.types';

/**
 * Consumes Hermes `--format stream-json` stdout (one JSON object per line):
 *   system/init → text deltas | tool_use | tool_result → result (always last).
 * Text deltas are coalesced into one `text` event per assistant segment so traces stay readable
 * and storage stays small; everything else is forwarded as-is.
 */
export class StreamJsonParser {
  private buffer = '';
  private pendingText = '';
  private pendingTs: Date | null = null;
  readonly toolCalls: string[] = [];
  result: Record<string, unknown> | null = null;
  /** Concatenated text deltas: fallback answer if the process dies before `result`. */
  streamedText = '';
  malformedLines = 0;

  constructor(private readonly emit: (e: AgentEvent) => void) {}

  push(chunk: string): void {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) this.handleLine(line);
    }
  }

  end(): void {
    const rest = this.buffer.trim();
    this.buffer = '';
    if (rest) this.handleLine(rest);
    this.flushText();
  }

  private handleLine(line: string): void {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line);
    } catch {
      // Non-JSON on stdout (a stray print from a tool/plugin): keep it visible, never crash.
      this.malformedLines++;
      this.flushText();
      this.emit({ type: 'platform', ts: new Date(), payload: { note: 'non-JSON stdout line', line: line.slice(0, 2000) } });
      return;
    }
    const ts = typeof obj.timestamp === 'number' ? new Date(obj.timestamp) : new Date();
    const { type, timestamp: _t, ...payload } = obj;
    switch (type) {
      case 'text': {
        const t = String(obj.text ?? '');
        if (!this.pendingText) this.pendingTs = ts;
        this.pendingText += t;
        this.streamedText += t;
        return;
      }
      case 'tool_use':
        this.flushText();
        this.toolCalls.push(String(obj.name ?? 'unknown'));
        this.emit({ type: 'tool_use', ts, payload });
        return;
      case 'tool_result':
        this.flushText();
        this.emit({ type: 'tool_result', ts, payload });
        return;
      case 'result':
        this.flushText();
        this.result = obj;
        this.emit({ type: 'result', ts, payload });
        return;
      case 'system':
        this.emit({ type: 'system', ts, payload });
        return;
      case 'transcript':
        this.flushText();
        this.emit({ type: 'transcript', ts, payload });
        return;
      case 'platform':
        this.flushText();
        this.emit({ type: 'platform', ts, payload });
        return;
      default:
        this.flushText();
        this.emit({ type: 'platform', ts, payload: { ...payload, unknownType: type } });
    }
  }

  private flushText(): void {
    if (!this.pendingText) return;
    this.emit({ type: 'text', ts: this.pendingTs ?? new Date(), payload: { text: this.pendingText } });
    this.pendingText = '';
    this.pendingTs = null;
  }
}
