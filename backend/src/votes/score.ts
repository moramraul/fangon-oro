export interface Score {
  points: number;
  fivePointVotes?: number;
  threePointVotes?: number;
}

// A five-point vote adds four extra points and a three-point vote adds two.
export function receivedVotes(score: Score): number {
  return (
    score.points -
    4 * (score.fivePointVotes ?? 0) -
    2 * (score.threePointVotes ?? 0)
  );
}

// Zero means a sporting tie; IDs only stabilize display order.
export function compareScores(a: Score, b: Score): number {
  return (
    b.points - a.points ||
    (b.fivePointVotes ?? 0) - (a.fivePointVotes ?? 0) ||
    (b.threePointVotes ?? 0) - (a.threePointVotes ?? 0)
  );
}
