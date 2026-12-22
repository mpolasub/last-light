// The phone's back camera, shown full-screen behind everything else.

// Phone main cameras see roughly this wide along their long side. Only used to
// place ammo crates, so being a few degrees out is not noticeable.
const LONG_SIDE_FOV = 66 * (Math.PI / 180);

export class Camera {
  constructor(video) {
    this.video = video;
    this.on = false;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.on) this.#revive();
    });
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(isSecureContext
        ? 'This browser cannot use the camera. Try Safari or Chrome.'
        : 'The camera only works on a secure link. Open the address that starts with https.');
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
    } catch (err) {
      if (err.name === 'NotAllowedError') throw new Error('Camera access is blocked. Allow it in your browser settings, then try again.');
      if (err.name === 'NotFoundError') throw new Error('No camera found on this device.');
      throw new Error('The camera is busy. Close other apps that use it, then try again.');
    }
    this.video.srcObject = stream;
    await this.video.play();
    this.on = true;
  }

  stop() {
    this.on = false;
    this.video.srcObject?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
  }

  // Phones stop the camera when you switch apps; pick it back up on return.
  async #revive() {
    const track = this.video.srcObject?.getVideoTracks()[0];
    try {
      if (!track || track.readyState === 'ended') await this.start();
      else await this.video.play();
    } catch { this.on = false; }
  }

  get ready() { return this.on && this.video.videoWidth > 0; }

  /** The square around the crosshair that body detection looks at. */
  crop(zoom) {
    const { videoWidth: w, videoHeight: h } = this.video;
    const side = Math.min(w, h) / zoom;
    return { x: (w - side) / 2, y: (h - side) / 2, side };
  }

  /** Vertical field of view of what is actually visible, in degrees. */
  viewFov(zoom) {
    const w = this.video.videoWidth || innerWidth, h = this.video.videoHeight || innerHeight;
    const focal = Math.max(w, h) / 2 / Math.tan(LONG_SIDE_FOV / 2);
    const scale = Math.max(innerWidth / w, innerHeight / h) * zoom;
    return (2 * Math.atan(innerHeight / scale / 2 / focal) * 180) / Math.PI;
  }
}
