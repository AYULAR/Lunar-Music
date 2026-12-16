const { computeNormalizationGain } = require('./audio-math');

const EQ_FREQS = [60, 230, 910, 3400, 10000];

/**
 * Compute mpv pitch property + optional rubberband formant-preserving filter.
 */
function computeMpvPitchConfig(settings) {
  const s = settings || {};
  const semis = Math.max(-12, Math.min(12, Math.round(Number(s.pitchSemitones) || 0)));
  const scale = Math.pow(2, semis / 12);
  if (semis !== 0 && s.pitchPreserveFormant) {
    return {
      mpvPitchProp: 1,
      rubberbandFilter: `rubberband=pitch-scale=${scale.toFixed(6)}:formant=preserved`
    };
  }
  return {
    mpvPitchProp: semis !== 0 ? scale : 1,
    rubberbandFilter: ''
  };
}

/**
 * Build mpv `--af` / `af` filter chain string matching Lunar Music audio settings.
 */
function buildMpvAudioFilters(settings, trackLoudnessDb = null) {
  const s = settings || {};
  const preampDb = s.eqEnabled ? Math.max(-12, Math.min(12, Number(s.preampDb) || 0)) : 0;
  const normGain = computeNormalizationGain(trackLoudnessDb, s.loudnessNormalize === true);
  const normDb = s.loudnessNormalize === true ? (20 * Math.log10(normGain)) : 0;
  const totalDb = preampDb + normDb;

  const lavfiParts = [];
  if (Math.abs(totalDb) >= 0.05) {
    lavfiParts.push(`volume=${totalDb.toFixed(2)}dB`);
  }
  if (s.eqEnabled) {
    const gains = Array.isArray(s.eqGains) ? s.eqGains : [];
    for (let i = 0; i < EQ_FREQS.length; i++) {
      const g = Math.max(-12, Math.min(12, Number(gains[i]) || 0));
      if (Math.abs(g) >= 0.05) {
        lavfiParts.push(`equalizer=f=${EQ_FREQS[i]}:t=q:w=0.9:g=${g.toFixed(1)}`);
      }
    }
  }
  if (s.skipSilence) {
    lavfiParts.push('silenceremove=stop_periods=-1:stop_duration=0.6:stop_threshold=-42dB');
  }
  if (s.limiter !== false && lavfiParts.length > 0) {
    lavfiParts.push('alimiter=limit=0.95:attack=5:release=50');
  }

  const filters = [];
  const { rubberbandFilter } = computeMpvPitchConfig(s);
  if (rubberbandFilter) filters.push(rubberbandFilter);
  if (lavfiParts.length) filters.push(`lavfi=[${lavfiParts.join(',')}]`);
  return filters.join(',');
}

module.exports = {
  EQ_FREQS,
  computeMpvPitchConfig,
  buildMpvAudioFilters
};
