/**
 * Compute linear output gain factor from YouTube Music `loudnessDb`.
 * Positive `loudnessDb` means a loud track (attenuate); negative means quiet (boost).
 */
function computeNormalizationGain(loudnessDb, enabled) {
  const n = Number(loudnessDb);
  if (!enabled || !Number.isFinite(n)) return 1;
  const gainDb = Math.max(-12, Math.min(9, -n));
  return Math.pow(10, gainDb / 20);
}

module.exports = { computeNormalizationGain };
