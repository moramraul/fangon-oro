import type { Edition } from '../editions/edition.schema';

export const DEFAULT_REVEAL_INTERVAL_SECONDS = 1800;
export const REVEAL_BATCH_SIZE = 5;
const LEGACY_INTERVAL = 30 * 60 * 1000;
const LEGACY_BATCH_SIZE = 5;

export function publication(edition: Edition | null, now = Date.now()) {
  if (!edition) return { state: 'hidden', positions: [], nextRevealAt: null };
  if (edition.status === 'open')
    return { state: 'published', positions: [], nextRevealAt: null };
  const { state, positions, nextRevealAt, resultsAvailableAt } =
    galaPublication(edition, now);
  if (
    state === 'published' &&
    resultsAvailableAt &&
    now < Date.parse(resultsAvailableAt)
  )
    return { state: 'revealing', positions, nextRevealAt: null };
  return { state, positions, nextRevealAt };
}

// Read the frozen ordering, including when a tie spans two batches.
export function galaPublication(edition: Edition, now = Date.now()) {
  const totalParticipants = edition.finalRanking?.entries.length ?? 0;
  const batchSize = edition.revealBatchSize ?? REVEAL_BATCH_SIZE;
  const legacy = !edition.revealStartedAt;
  const interval = legacy
    ? LEGACY_INTERVAL
    : (edition.revealIntervalSeconds ?? DEFAULT_REVEAL_INTERVAL_SECONDS) * 1000;
  const start = (edition.revealStartedAt ?? edition.closedAt)?.getTime();
  const started = edition.status === 'closed' && start !== undefined;
  const legacyPositions = legacy
    ? [
        ...new Set(
          edition.finalRanking?.entries.map((entry) => entry.position),
        ),
      ].sort((a, b) => b - a)
    : [];
  // Older closures using batches of four can leave the winner alone.
  const mergeWinnerBatch =
    batchSize === 4 &&
    totalParticipants > batchSize &&
    totalParticipants % batchSize === 1;
  const totalBatches = legacy
    ? Math.ceil(legacyPositions.length / LEGACY_BATCH_SIZE)
    : Math.ceil(totalParticipants / batchSize) - Number(mergeWinnerBatch);
  const currentBatch = started
    ? Math.min(
        totalBatches,
        Math.max(0, Math.floor((now - start) / interval) + 1),
      )
    : 0;
  const released = new Set(
    legacyPositions.slice(0, currentBatch * LEGACY_BATCH_SIZE),
  );
  const remainingSlots =
    currentBatch === totalBatches
      ? 0
      : totalParticipants - currentBatch * batchSize;
  const entries = started
    ? (edition.finalRanking?.entries ?? []).flatMap((entry, index) =>
        (legacy ? released.has(entry.position) : index >= remainingSlots)
          ? [{ entry, slot: index + 1 }]
          : [],
      )
    : [];
  const complete = started && currentBatch === totalBatches;
  const nextRevealAt =
    started && !complete
      ? new Date(start + currentBatch * interval).toISOString()
      : null;
  const nextPositions = nextRevealAt
    ? legacy
      ? legacyPositions.slice(
          currentBatch * LEGACY_BATCH_SIZE,
          (currentBatch + 1) * LEGACY_BATCH_SIZE,
        )
      : [
          totalParticipants - entries.length,
          currentBatch + 1 === totalBatches
            ? 1
            : Math.max(1, totalParticipants - entries.length - batchSize + 1),
        ]
    : [];
  const state = !started ? 'hidden' : complete ? 'published' : 'revealing';
  // The protected gala can fetch the last batch before the auxiliary views open.
  const resultsAvailableAt =
    started && !legacy && totalBatches
      ? new Date(start + (totalBatches - 1) * interval + 25000).toISOString()
      : null;
  return {
    state,
    positions: [...new Set(entries.map(({ entry }) => entry.position))].sort(
      (a, b) => b - a,
    ),
    totalParticipants,
    totalBatches,
    currentBatch,
    revealedCount: entries.length,
    nextRevealAt,
    resultsAvailableAt,
    nextPositions,
    entries,
  };
}
