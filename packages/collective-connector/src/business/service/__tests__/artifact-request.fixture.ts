import type { CollectiveServiceStore } from '../store.js';

/** The operation is there once the service has written its state to disk, however long that disk takes. */
export async function nextArtifactOperation(
  store: CollectiveServiceStore,
  credential: string,
  coordinates: { serviceInstanceId: string; collectiveId: string; connectionId: string },
) {
  const deadline = performance.now() + 20_000;
  do {
    const operation = store.pollArtifactOperations(credential, coordinates)[0];
    if (operation) return operation;
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  } while (performance.now() < deadline);
  throw new Error('Expected an admitted owner operation');
}
