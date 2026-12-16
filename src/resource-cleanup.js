/** Drain owned disposers in reverse registration order, even if one fails. */
export function releaseResources(releases) {
  const errors = []
  while (releases.length) {
    try {
      releases.pop()()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Resource cleanup failed')
}

export function rollbackResources(release, setupError) {
  try {
    release()
  } catch (cleanupError) {
    throw new AggregateError([setupError, cleanupError], 'Setup failed and cleanup reported an error', { cause: setupError })
  }
  throw setupError
}
