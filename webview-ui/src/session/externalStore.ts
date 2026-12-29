/** A subscribe for `useSyncExternalStore` when there is nothing to watch. */
export function noSubscription(): () => void {
  return () => undefined;
}
