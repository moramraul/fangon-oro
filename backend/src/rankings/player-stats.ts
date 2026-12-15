import { Ranking } from './models/ranking.model';
import type { RankingSnapshot } from './snapshots/ranking-snapshot.schema';

function empty(id: string) {
  return {
    id,
    name: '',
    points: 0,
    fivePointVotes: 0,
    threePointVotes: 0,
    eventsParticipated: 0,
    wins: 0,
    podiums: 0,
    positionSum: 0,
  };
}
export function playerStats(id: string, snapshots: RankingSnapshot[]) {
  const totals = new Map<string, ReturnType<typeof empty>>();
  const timeline = snapshots.flatMap(({ event, eventRanking }) => {
    if (!event || !eventRanking) return [];
    for (const row of eventRanking.entries) {
      const total = totals.get(row.id) ?? empty(row.id);
      total.points += row.points;
      total.fivePointVotes += row.fivePointVotes ?? 0;
      total.threePointVotes += row.threePointVotes ?? 0;
      total.eventsParticipated++;
      total.positionSum += row.position;
      if (eventRanking.leaderIds.includes(row.id)) total.wins++;
      if (row.position <= 3) total.podiums++;
      totals.set(row.id, total);
    }
    const player = eventRanking.entries.find((row) => row.id === id);
    const accumulated = totals.get(id)?.points ?? 0;
    const ranking = Ranking.from(
      [...totals.values()],
      [...totals.values()].reduce((sum, p) => sum + p.points, 0),
    );
    return [
      {
        id: event.id,
        name: event.name,
        date: event.startDate,
        editionId: event.editionId,
        points: player?.points ?? null,
        position: player?.position ?? null,
        accumulated,
        rank: ranking.entries.find((row) => row.id === id)?.position ?? null,
      },
    ];
  });
  function metrics(p: ReturnType<typeof empty>) {
    const { points, eventsParticipated: events, wins, podiums } = p;
    return {
      points,
      events,
      wins,
      podiums,
      average: events ? points / events : 0,
      participation: timeline.length ? (100 * events) / timeline.length : 0,
    };
  }
  const player = totals.get(id) ?? empty(id);
  const values = metrics(player);
  const others = [...totals.values()].filter((p) => p.id !== id).map(metrics);
  const comparisons = (Object.keys(values) as (keyof typeof values)[]).map(
    (key) => {
      const value = values[key];
      const scores = others.map((p) => p[key]);
      return {
        key,
        value,
        mean: scores.length
          ? scores.reduce((a, b) => a + b, 0) / scores.length
          : null,
        max: key === 'participation' ? 100 : Math.max(value, ...scores),
        rank: player.eventsParticipated
          ? 1 + scores.filter((n) => n > value).length
          : null,
      };
    },
  );
  const played = timeline.filter((row) => row.points !== null);
  function highlight(direction: number) {
    // In a tie prefer the better (or worse) finish, then the earliest date.
    const row = played
      .slice()
      .sort(
        (a, b) =>
          direction * (b.points! - a.points! || a.position! - b.position!),
      )[0];
    if (!row) return null;
    return {
      ...row,
      image:
        snapshots.find((s) => s.event?.id === row.id)?.event?.image ?? null,
    };
  }
  const best = highlight(1);
  return {
    summary: {
      ...values,
      rank: timeline.at(-1)?.rank ?? null,
      record: best?.points ?? null,
      averagePosition: values.events
        ? player.positionSum / values.events
        : null,
    },
    comparisons,
    history: played,
    best,
    worst: highlight(-1),
  };
}
