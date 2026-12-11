const NETWORK_TYPE_SCORE = {
  'slow-2g': 10,
  '2g': 30,
  '3g': 60,
  '4g': 85
};

export function estimateNetworkQuality({ online = true, effectiveType, downlink } = {}) {
  if (!online) return 0;

  const estimates = [];
  const typeScore = NETWORK_TYPE_SCORE[String(effectiveType || '').toLowerCase()];
  if (Number.isFinite(typeScore)) estimates.push(typeScore);

  const parsedDownlink = Number(downlink);
  if (Number.isFinite(parsedDownlink) && parsedDownlink > 0) {
    estimates.push(Math.min(100, Math.round(parsedDownlink * 20)));
  }

  return estimates.length
    ? estimates.reduce((total, score) => total + score, 0) / estimates.length
    : null;
}

export function getAdaptiveSyncConcurrency({ effectiveType, downlink, saveData = false } = {}) {
  if (saveData) return 1;

  const type = String(effectiveType || '').toLowerCase();
  if (type === 'slow-2g') return 1;
  if (type === '2g') return 3;
  if (type === '3g') return 6;

  const parsedDownlink = Number(downlink);
  if (Number.isFinite(parsedDownlink) && parsedDownlink > 0) {
    if (parsedDownlink < 0.5) return 1;
    if (parsedDownlink < 1.5) return 2;
    if (parsedDownlink < 5) return 6;
    return 12;
  }

  if (type === '4g') return 12;
  return 12;
}
