import { vi } from 'vitest';
import type { CollectiveServiceStore } from '../store.js';

/** The operation is there once the service has written its state to disk, however long that disk takes. */
export function nextArtifactOperation(
  store: CollectiveServiceStore,
  credential: string,
  coordinates: { serviceInstanceId: string; collectiveId: string; connectionId: string },
) {
  return vi.waitFor(
    () => {
      const operation = store.pollArtifactOperations(credential, coordinates)[0];
      if (!operation) throw new Error('Expected an admitted owner operation');
      return operation;
    },
    { timeout: 20_000, interval: 5 },
  );
}
