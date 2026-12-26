// Only on a panorama's disposable QA page. The same two renderers watched by waitQuiet
// select tiles for all the bearings at once. A turn otherwise cancels queued tiles no
// longer in the frustum and the LRU discards parsed tiles before we turn back.
export const BEGIN_PANORAMA = `(() => {
  const q = window.__perfQuiet;
  if (q?.renderers?.length !== 2) throw new Error("both PLATEAU renderers must be under quiet watch");
  if (!q.panoramaCache) {
    // About four horizontal fields of view per circle. Retain their CPU meshes for
    // this document only. The normal GPU unload, LOD, mask and tile queues stay in force.
    for (const { lruCache: cache } of q.renderers) {
      cache.maxBytesSize *= 4;
      cache.minBytesSize = Math.floor(cache.maxBytesSize * 0.85);
      cache.maxSize *= 4;
      cache.minSize = Math.floor(cache.maxSize * 0.85);
    }
    q.panoramaCache = true;
  }
  q.panorama = { cameras: [], events: q.events, started: performance.now() };
  return true;
})()`;

// Copy the actual matrices after debug.camera.place and waitDrawn: the placed eye
// has been through the game's ground and geodetic conversion. A scene Object3D.clone()
// does not carry the projection. Only PLATEAU traversal ever sees these cameras.
export const HOLD_BEARING = `(() => {
  const q = window.__perfQuiet;
  const source = __game.camera;
  const copy = new source.constructor();
  copy.matrixWorld.copy(source.matrixWorld);
  copy.matrixWorldInverse.copy(source.matrixWorldInverse);
  copy.projectionMatrix.copy(source.projectionMatrix);
  q.panorama.cameras.push(copy);
  for (const tiles of q.renderers) {
    const size = tiles.getResolution(source, { copy: ({ x, y }) => ({ x, y }) });
    if (!size?.x || !size.y) throw new Error("PLATEAU camera has no resolution");
    tiles.setCamera(copy);
    tiles.setResolution(copy, size.x, size.y);
  }
  return true;
})()`;

export const END_PANORAMA = `(() => {
  const q = window.__perfQuiet;
  const { cameras, started, events } = q.panorama;
  for (const tiles of q.renderers) {
    for (const camera of cameras) tiles.deleteCamera(camera);
  }
  delete q.panorama;
  return {
    bearings: cameras.length + 1,
    seconds: Math.round((performance.now() - started) / 100) / 10,
    tileEvents: q.events - events,
    caches: q.renderers.map(({ lruCache: cache }) => ({
      mib: Math.round(cache.cachedBytes / 1048576),
      full: cache.isFull(),
    })),
  };
})()`;
