/** Studio-surface operations Studio's bridge does not offer: project.delete would skip "Remove from this browser" (DESIGN 33.7, N3; MP-API-022's explicit local action). The docs' table reads it too. */
export const OFF_STUDIO_BRIDGE: ReadonlySet<string> = new Set(['project.delete']);
