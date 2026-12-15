import { receivedVotes } from '../votes/score';
import { publication } from './publication';
import { EditionsService } from '../editions/editions.service';
import { Types } from 'mongoose';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { playerStats } from './player-stats';
import { SnapshotEntry } from './snapshots/ranking-snapshot.schema';
import { RankingSnapshotsService } from './snapshots/ranking-snapshots.service';

@Injectable()
export class StatsService {
  constructor(
    private readonly snapshots: RankingSnapshotsService,
    private readonly editions: EditionsService,
  ) {}

  private async context(selection?: string, role = 'USER') {
    if (
      selection !== undefined &&
      (typeof selection !== 'string' ||
        (selection !== 'global' && !Types.ObjectId.isValid(selection)))
    )
      throw new BadRequestException('Select an edition ID or global');
    const snapshot = await this.snapshots.latest();
    const scope = selection === 'global' ? 'global' : 'edition';
    const edition =
      scope === 'global'
        ? null
        : selection
          ? await this.editions.find(selection)
          : await this.editions.current();
    const editionId = edition?._id.toHexString() ?? null;
    const entries: SnapshotEntry[] =
      scope === 'global'
        ? (snapshot?.generalRanking?.entries ?? [])
        : edition?.status === 'closed'
          ? (edition.finalRanking?.entries ?? [])
          : editionId
            ? (snapshot?.editions?.[editionId] ?? [])
            : [];
    const editions = await this.editions.list();
    const visible = edition
      ? publication(edition).state === 'published'
      : (role === 'USER' || role === 'ADMIN') &&
        editions.every(
          (item) =>
            item.resultsPublished !== false ||
            !snapshot?.editions?.[item.id]?.length,
        );
    return { snapshot, scope, edition, editionId, entries, editions, visible };
  }

  async player(id: string, selection?: string, role = 'USER') {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid user ID');
    const { editionId, editions, visible, entries, scope } = await this.context(
      selection,
      role,
    );
    const base = { editionId, editions, scope, locked: !visible };
    if (!visible) return base;
    const editionIds = editions
      .filter(
        (e) => e.resultsPublished && (scope === 'global' || e.id === editionId),
      )
      .map((e) => e.id);
    const [players, events] = await Promise.all([
      this.snapshots.playerNames([
        ...new Set([...entries.map((e) => e.id), id]),
      ]),
      this.snapshots.playerEvents(editionIds),
    ]);
    const player = players.find((p) => p.id === id);
    if (!player) throw new NotFoundException('Player not found');
    const stats = playerStats(id, events);
    const comments = await this.snapshots.playerComments(
      id,
      stats.history.map((e) => e.id),
    );
    return { ...base, player, players, ...stats, comments };
  }

  async get(selection?: string, role = 'USER') {
    const { snapshot, scope, edition, editionId, entries, editions, visible } =
      await this.context(selection, role);
    const people =
      visible && entries.length
        ? await this.people(entries, editionId ?? undefined)
        : [];
    const minimumEvents = 3;
    const definitions = [
      {
        id: 'mister-five',
        title: 'Mister 5',
        description: 'Líder en actuaciones legendarias',
        field: 'fives',
        minimum: false,
      },
      {
        id: 'mister-three',
        title: 'Mister 3',
        description: 'El guarro en la sombra',
        field: 'threes',
        minimum: false,
      },
      {
        id: 'mister-one',
        title: 'Mister 1',
        description: 'Siempre deja un detalle',
        field: 'ones',
        minimum: false,
      },
      {
        id: 'anti-fangon',
        title: 'El anti fangón',
        description: "Ganador de la Calzon's",
        field: 'received',
        minimum: true,
      },
      {
        id: 'events-won',
        title: 'Ganó más eventos',
        description: 'Primer puesto en más eventos',
        field: 'wins',
        minimum: false,
        unit: 'events',
      },
      {
        id: 'events-voted',
        title: 'Fue votado en más eventos',
        description: 'Recibió al menos un voto en cada evento contado',
        field: 'voted',
        minimum: false,
        unit: 'events',
      },
      {
        id: 'events-fewest-votes',
        title: 'Más eventos con menos votos',
        description: 'Veces que recibió el menor número de votos del evento',
        field: 'fewest',
        minimum: false,
        unit: 'events',
      },
      {
        id: 'distinct-voters',
        title: 'Fue votado por más personas distintas',
        description: 'Cada votante cuenta una vez por participante',
        field: 'distinctVoters',
        minimum: false,
        unit: 'people',
      },
      {
        id: 'events-participated',
        title: 'Participó en más eventos',
        description: 'Participaciones en eventos oficiales cerrados',
        field: 'eventsParticipated',
        minimum: false,
        unit: 'events',
      },
      {
        id: 'points-per-event',
        title: `Mejor media de puntos por evento (mínimo ${minimumEvents} eventos)`,
        description:
          'Puntos recibidos por evento jugado, incluidos los de cero puntos',
        field: 'pointsPerEvent',
        minimum: false,
        unit: 'points-per-event',
      },
    ] as const;
    const categories = definitions.map((definition) => {
      const { field, minimum } = definition;
      const average = field === 'pointsPerEvent';
      const eligible = people.filter((person) =>
        average
          ? person.eventsParticipated >= minimumEvents
          : minimum || person[field] > 0,
      );
      const counts = eligible.map((person) => person[field]);
      const votes =
        minimum && counts.length ? Math.min(...counts) : Math.max(0, ...counts);
      const leaders = eligible.filter((person) => person[field] === votes);
      return { definition, eligible, votes, leaders };
    });
    // Reserve outright wins first, then resolve tied categories in display order.
    const won = new Set(
      categories.flatMap(({ leaders }) =>
        leaders.length === 1 ? [leaders[0].id] : [],
      ),
    );
    return {
      scope,
      editionId,
      editionName: edition?.name ?? null,
      editions,
      locked: !visible,
      players: people.map(({ id, name }) => ({ id, name })),
      calculatedAt:
        edition?.status === 'closed'
          ? (edition.closedAt?.toISOString() ?? null)
          : scope === 'global' || (editionId && snapshot?.editions?.[editionId])
            ? (snapshot?.calculatedAt?.toISOString() ?? null)
            : null,
      awards: !people.length
        ? []
        : categories.map(({ definition, eligible, votes, leaders }) => {
            const { id, title, description, field, minimum } = definition;
            const sharesTies = 'unit' in definition;
            const compare = (
              a: (typeof people)[number],
              b: (typeof people)[number],
            ) =>
              (minimum ? a[field] - b[field] : b[field] - a[field]) ||
              Number(won.has(a.id)) - Number(won.has(b.id)) ||
              (sharesTies ? 0 : b.eventsParticipated - a.eventsParticipated);
            const top = eligible.sort(compare).slice(0, 5);
            let position = 1;
            const ranking = top.map((person, index) => {
              if (index && compare(top[index - 1], person) !== 0)
                position = index + 1;
              const { id, name, avatar } = person;
              return { id, name, avatar, position, value: person[field] };
            });
            const winners = leaders.filter(
              (person) => compare(top[0], person) === 0,
            );
            for (const winner of winners) won.add(winner.id);
            return {
              id,
              title,
              description,
              ranking,
              votes,
              ...(sharesTies ? { unit: definition.unit } : {}),
              people: winners.map(({ id, name, avatar }) => ({
                id,
                name,
                avatar,
              })),
            };
          }),
    };
  }

  private async people(entries: SnapshotEntry[], editionId?: string) {
    const [ranking, { wins, voted, fewest, distinctVoters }] =
      await Promise.all([
        this.snapshots.withParticipation(entries, editionId),
        this.snapshots.eventAwardCounts(editionId),
      ]);
    return ranking.entries.map((entry) => {
      const ones =
        entry.points - 5 * entry.fivePointVotes - 3 * entry.threePointVotes;
      return {
        id: entry.id,
        name: entry.name,
        avatar: entry.avatar ?? null,
        eventsParticipated: entry.eventsParticipated ?? 0,
        pointsPerEvent: entry.eventsParticipated
          ? entry.points / entry.eventsParticipated
          : 0,
        wins: wins.get(entry.id) ?? 0,
        voted: voted.get(entry.id) ?? 0,
        fewest: fewest.get(entry.id) ?? 0,
        distinctVoters: distinctVoters.get(entry.id) ?? 0,
        fives: entry.fivePointVotes,
        threes: entry.threePointVotes,
        ones,
        received: receivedVotes(entry),
      };
    });
  }
}
