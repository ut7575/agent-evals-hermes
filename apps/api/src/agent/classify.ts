/**
 * Separates "the agent failed the task" (a RESULT — counted in stats, never retried) from
 * "we could not measure the agent" (INFRA — retried with backoff, excluded from stats if it
 * keeps failing). Mixing the two is the most common way eval numbers lie: a provider outage
 * during one arm would look like a regression.
 */
export type FailureClass = { kind: 'infra'; retryable: boolean; reason: string } | { kind: 'agent' } | { kind: 'none' };

const TRANSIENT = [
  /\b429\b/,
  /rate[ _-]?limit/i,
  /too many requests/i,
  /\b50[0234]\b/,
  /overloaded/i,
  /service unavailable/i,
  /bad gateway/i,
  /gateway time-?out/i,
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND/,
  /connection (?:error|reset|refused|aborted)/i,
  /APIConnectionError|APITimeoutError|InternalServerError|RateLimitError/,
  /upstream.*(?:error|unavailable)/i,
  /provider returned error/i,
];

const PERMANENT = [
  /\b401\b|unauthori[sz]ed|invalid api key|no auth credentials/i,
  /\b402\b|insufficient (?:credits|funds|balance)/i,
  /model .*not (?:found|available|supported)|no endpoints found|is not a valid model/i,
  /No (?:inference|LLM) provider configured|ProviderNotConfiguredError|credentials? (?:missing|not configured)/i,
];

/** Driver exit codes (runtime/hermes_driver.py): 2 = malformed request (our bug), 3 = driver crashed. */
const DRIVER_BAD_REQUEST = 2;
const DRIVER_CRASH = 3;

export function classifyFailure(input: {
  exitCode: number | null;
  error: string | null;
  incomplete: boolean;
  timedOut: boolean;
  cancelled: boolean;
  stderrTail: string;
}): FailureClass {
  if (input.cancelled) return { kind: 'none' };
  if (input.timedOut) return { kind: 'agent' }; // slow agents are a quality problem, not infra
  const text = `${input.error ?? ''}\n${input.stderrTail}`;
  const hasError = !!input.error || input.incomplete || (input.exitCode !== null && input.exitCode !== 0);
  if (!hasError) return { kind: 'none' };
  for (const re of PERMANENT) if (re.test(text)) return { kind: 'infra', retryable: false, reason: firstLine(text, re) };
  for (const re of TRANSIENT) if (re.test(text)) return { kind: 'infra', retryable: true, reason: firstLine(text, re) };
  if (input.exitCode === DRIVER_BAD_REQUEST) return { kind: 'infra', retryable: false, reason: input.error ?? 'bad driver request' };
  if (input.exitCode === DRIVER_CRASH) return { kind: 'infra', retryable: true, reason: input.error ?? 'agent driver crashed' };
  if (input.incomplete) {
    return { kind: 'infra', retryable: true, reason: `agent process exited (code ${input.exitCode}) without a result record` };
  }
  return { kind: 'agent' };
}

function firstLine(text: string, re: RegExp): string {
  const line = text.split('\n').find((l) => re.test(l)) ?? text;
  return line.trim().slice(0, 300);
}
