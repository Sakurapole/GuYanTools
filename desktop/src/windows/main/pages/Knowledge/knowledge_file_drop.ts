export function getDroppedFilePaths(dataTransfer?: DataTransfer | null): string[] {
  if (!dataTransfer?.files?.length) return [];
  return Array.from(dataTransfer.files)
    .map((file) => (file as File & { path?: string }).path?.trim() ?? '')
    .filter(Boolean);
}

export function containsDroppedFiles(dataTransfer?: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return (
    Array.from(dataTransfer.types ?? []).includes('Files') || Boolean(dataTransfer.files?.length)
  );
}
