'use strict'

const lifecycleState = row => row.deletedAt != null ? 'deleted' : row.archivedAt != null ? 'archived' : 'active'
const isActive = row => !!row && lifecycleState(row) === 'active'
const isPublicCompetition = row => isActive(row) && row.displayEnabled === true
const includesLifecycle = (row, filter) => filter === 'all' || (filter === 'available' ? row.deletedAt == null : lifecycleState(row) === filter)

module.exports = { isActive, isPublicCompetition, includesLifecycle, lifecycleState }
