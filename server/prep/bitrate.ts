// Bitrate budget for prepared films. Pure: the caller measures the upload.
//
// Approved in the design doc (T6 film prep):
//   D3  cap = 70% of the measured upload minus a 1.5 Mbps camera budget
//       (10 Mbps up -> 5.5 Mbps), never below a 1.5 Mbps floor
//   D4  the second rendition is 720p at 50% of the cap

export const UPLOAD_SHARE_PERCENT = 70;
export const CAMERA_BUDGET_BPS = 1_500_000;
export const MIN_CAP_BPS = 1_500_000;
export const LOW_RENDITION_PERCENT = 50;

/**
 * Total bitrate (video + audio) a prepared main rendition may use.
 * An unknown or nonsensical measurement gets the floor, never more.
 */
export function bitrateCapBps(measuredUploadBps: number): number {
  if (!Number.isFinite(measuredUploadBps) || measuredUploadBps <= 0) return MIN_CAP_BPS;
  // integer arithmetic: 0.7 * x drifts in floating point
  const share = Math.floor((measuredUploadBps * UPLOAD_SHARE_PERCENT) / 100);
  return Math.max(MIN_CAP_BPS, share - CAMERA_BUDGET_BPS);
}

/** Total bitrate of the 720p rendition. */
export function lowRenditionBps(capBps: number): number {
  return Math.floor((capBps * LOW_RENDITION_PERCENT) / 100);
}
