// Which way the phone is pointing, from its motion sensors.
import { Euler, MathUtils, Quaternion, Vector3 } from '/vendor/three/three.module.js';

const Z = new Vector3(0, 0, 1);
const OUT_OF_BACK = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2); // camera looks out the back
const euler = new Euler(), roll = new Quaternion(), up = new Vector3();

export class Motion {
  constructor() {
    this.active = false;
    this.quaternion = new Quaternion();
    this.rightSideUp = 0; // 1: right edge of the page points up, -1: left edge does
  }

  /** iPhones ask permission, and only from inside a tap. */
  async start() {
    const E = window.DeviceOrientationEvent;
    if (!E || this.listening) return;
    if (typeof E.requestPermission === 'function') {
      try { if ((await E.requestPermission()) !== 'granted') return; } catch { return; }
    }
    this.listening = true;
    addEventListener('deviceorientation', (e) => {
      if (e.alpha == null || e.beta == null) return; // laptops send one empty event
      this.active = true;
      const angle = screen.orientation?.angle ?? window.orientation ?? 0;
      const r = MathUtils.degToRad;
      euler.set(r(e.beta), r(e.alpha), r(-e.gamma), 'YXZ');
      this.quaternion.setFromEuler(euler).multiply(OUT_OF_BACK).multiply(roll.setFromAxisAngle(Z, -r(angle)));
      this.rightSideUp = up.set(0, 1, 0).applyQuaternion(roll.copy(this.quaternion).invert()).x;
    });
  }
}
