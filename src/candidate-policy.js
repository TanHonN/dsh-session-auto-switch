export function mainViewSessionId(listState) {
  const byId = listState?.byId
  if (byId === null || typeof byId !== 'object') return undefined
  const current = Object.values(byId).find(row => (row?.retainedBy?.mainView ?? 0) > 0)
  return typeof current?.id === 'string' ? current.id : undefined
}

/** Return the current Session, best target, and optional pending request identity. */
export function selectCandidate(listState, statusSnapshot, readingReady, options = {}) {
  if (listState?.phase !== 'ready' || readingReady !== true) return null
  if (statusSnapshot === null || typeof statusSnapshot?.get !== 'function') return null

  const byId = listState.byId
  if (byId === null || typeof byId !== 'object') return null
  const sessionId = mainViewSessionId(listState)
  if (sessionId === undefined) return null
  if (options.requireRunningCurrent !== false) {
    const status = statusSnapshot.get(sessionId)
    if (status?.running !== true || pendingState(status.pendingInteraction, sessionId) !== null) return null
  }
  if (!Array.isArray(listState.ids)) return null

  const candidates = []
  for (const id of listState.ids) {
    const row = byId[id]
    if (typeof id !== 'string' || row?.id !== id || id === sessionId) continue
    if (options.archivedSessionIds?.has(id)) continue
    if (row.blank !== false || row.origin === 'subagent' || row.origin === 'side') continue
    if (!Number.isFinite(row.updatedAt)) continue

    const status = statusSnapshot.get(id)
    const interaction = status?.pendingInteraction
    const pending = pendingState(interaction, id)
    if (pending === 'unready') continue
    if (pending === 'waiting') {
      const requestKey = JSON.stringify([id, interaction.kind, interaction.key])
      if (!options.skippedRequestKeys?.has(requestKey)) candidates.push({ row, requestKey })
    } else if (status?.running === false && status.completionUnread === true) {
      candidates.push({ row, requestKey: null })
    }
  }

  const direction = options.targetOrder === 'oldest' ? 1 : -1
  candidates.sort((left, right) => Number(left.requestKey === null) - Number(right.requestKey === null)
    || direction * (left.row.updatedAt - right.row.updatedAt)
    || compareIds(left.row.id, right.row.id))
  const target = candidates[0]
  return target === undefined ? null : { sessionId, targetId: target.row.id, requestKey: target.requestKey }
}

export function isQuestionInteraction(interaction) {
  return interaction?.kind === 'question' || interaction?.kind === 'plan-review'
}

/** Null means there is no blocking request; an unready projection cannot be selected. */
function pendingState(interaction, sessionId) {
  if (interaction == null) return null
  if (interaction.sessionId !== sessionId || typeof interaction.key !== 'string' || !interaction.key) return 'unready'
  if (interaction.kind === 'approval') {
    if (interaction.answerable === true) return 'waiting'
    return interaction.answerable === false ? null : 'unready'
  }
  if (!isQuestionInteraction(interaction)) return 'unready'
  if (interaction.review !== undefined) return null
  const card = interaction.getSnapshot?.()
  if (card?.closed === true || card?.state === 'continued') return null
  if (card?.state === 'open' && card.channel === 'waterfall') return 'waiting'
  return 'unready'
}

function compareIds(left, right) {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}
