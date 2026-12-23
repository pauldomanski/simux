/* The adapter contract, and nothing else.
 *
 * CHAT_WIRING step C1, CHAT_PROVIDERS section 1 verbatim. An adapter owns
 * one provider's wire shape end to end: it constructs its own payload from
 * DMUX's canonical messages and streams back ProviderEvents. The UI never
 * sees a provider shape, which is the single rule that makes the account and
 * model doors real: the same thread runs through a different adapter and the
 * messages do not change.
 *
 * `capabilities()` is where the model list lives. The UI draws models from
 * it and never from a hardcoded list of its own; that is the defect the plan
 * records for Codex model pickers, where a wrong name sends a 400.
 */

import type {
  ProviderCapabilities,
  ProviderEvent,
  ProviderRequest,
  TokenEstimate,
} from '../../types/providers';

export interface ProviderAdapter {
  id: string;
  stream(req: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderEvent>;
  countTokens?(req: ProviderRequest): Promise<TokenEstimate>;
  capabilities(): ProviderCapabilities;
}
