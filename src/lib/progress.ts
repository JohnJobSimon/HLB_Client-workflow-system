// Progress % is always derived from stage counts — never stored,
// per the brief ("Never entered manually").

export function progressFromCounts(completed: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((completed / total) * 100);
}

export function progressPercent(stages: { status: string }[]): number {
  return progressFromCounts(stages.filter((s) => s.status === "completed").length, stages.length);
}
