export function createSnapshotStore(initialValue) {
  let value = initialValue
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(nextValue) {
      if (Object.is(value, nextValue)) return
      value = nextValue
      for (const listener of [...listeners]) listener()
    },
  }
}
