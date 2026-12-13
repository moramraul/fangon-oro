import { receivedVotes } from '../votes/score';
import { publication } from './publication';
import { EditionsService } from '../editions/editions.service';
import { Types } from 'mongoose';
import { BadRequestException, Injectable } from '@nestjs/common';
import { SnapshotEntry } from './snapshots/ranking-snapshot.schema';
import { RankingSnapshotsService } from './snapshots/ranking-snapshots.service';

@Injectable()
export class StatsService {
  constructor(
    private readonly snapshots: RankingSnapshotsService,
    private readonly editions: EditionsService,
  ) {}

  async get(selection?: string, role = 'USER') {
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
      : role === 'ADMIN' &&
        editions.every(
          (item) =>
            item.resultsPublished !== false ||
            !snapshot?.editions?.[item.id]?.length,
        );
    const people =
      visible && entries.length
        ? await this.people(entries, editionId ?? undefined)
        : [];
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
        title: 'Mejor media de puntos por evento',
        description: 'Puntos recibidos por evento jugado, incluidos los de cero puntos',
        field: 'pointsPerEvent',
        minimum: false,
        unit: 'points-per-event',
      },
    ] as const;
    return {
      scope,
      editionId,
      editionName: edition?.name ?? null,
      editions,
      locked: !visible,
      calculatedAt:
        edition?.status === 'closed'
          ? (edition.closedAt?.toISOString() ?? null)
          : scope === 'global' || (editionId && snapshot?.editions?.[editionId])
            ? (snapshot?.calculatedAt?.toISOString() ?? null)
            : null,
      awards: !people.length
        ? []
        : definitions.map((definition) => {
            const { id, title, description, field, minimum } = definition;
            const sharesTies = 'unit' in definition;
            const average = field === 'pointsPerEvent';
            const eligible = average
              ? people.filter((person) => person.eventsParticipated > 0)
              : people;
            const counts = eligible.map((person) => person[field]);
            const votes = minimum ? Math.min(...counts) : Math.max(0, ...counts);
            const winners =
              !minimum && !average && votes === 0
                ? []
                : eligible.filter((person) => person[field] === votes);
            const participation = Math.max(
              0,
              ...winners.map((person) => person.eventsParticipated),
            );
            const compare = (
              a: (typeof people)[number],
              b: (typeof people)[number],
            ) =>
              (minimum ? a[field] - b[field] : b[field] - a[field]) ||
              (sharesTies ? 0 : b.eventsParticipated - a.eventsParticipated);
            const leaders = eligible
              .filter((person) => minimum || average || person[field] > 0)
              .sort(compare)
              .slice(0, 5);
            let position = 1;
            const ranking = leaders.map((person, index) => {
              if (index && compare(leaders[index - 1], person) !== 0)
                position = index + 1;
              const { id, name, avatar } = person;
              return { id, name, avatar, position, value: person[field] };
            });
            return {
              id,
              title,
              description,
              ranking,
              votes,
              ...(sharesTies ? { unit: definition.unit } : {}),
              people: winners
                .filter(
                  (person) =>
                    sharesTies || person.eventsParticipated === participation,
                )
                .map(({ id, name, avatar }) => ({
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
