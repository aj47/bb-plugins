// bb works out whether a composer can send when it next renders, so right after
// a draft is filled in it still reports the empty one, and `submit` refuses.

const CHECK_MS = 30;
/** Long enough for a phone that just opened bb to load its model picker. */
export const READY_TIMEOUT_MS = 8000;

/**
 * Resolves once the composer can send. After the timeout it resolves anyway,
 * so `submit` can reject with bb's own reason.
 */
export async function whenReady(composer: { readonly isSubmittingBlocked: boolean }): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  do {
    await new Promise((resolve) => setTimeout(resolve, CHECK_MS));
  } while (composer.isSubmittingBlocked && Date.now() < deadline);
}
