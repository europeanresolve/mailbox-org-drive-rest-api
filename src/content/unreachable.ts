import type { DriveState } from "../http/health.ts";
import type { StorageError } from "../storage/errors.ts";

/** D-15: only probe-down and storage unavailable, never 429 / degraded. */
export function driveUnreachableForStale(
	driveState: () => DriveState,
): boolean {
	return driveState() === "unavailable";
}

export function storageUnreachableForStale(error: StorageError): boolean {
	return error.kind === "unavailable";
}
