/**
 * Game tuning. World units are CENTIMETRES (1 unit = 1 cm), so the house is
 * built at real scale and the mosquito is ~0.55 cm long.
 */
export const CFG = {
  mosquito: {
    /** Collision sphere radius (cm). */
    radius: 0.32,
    /** Cruise and boost top speeds (cm/s). A real mosquito does ~40–70 cm/s. */
    cruiseSpeed: 95,
    boostSpeed: 210,
    verticalSpeed: 70,
    /** How quickly velocity converges on the target velocity (1/s). */
    response: 5.5,
    /** Idle hover wobble strength (cm/s). */
    hoverWobble: 4.5,
    /** Gliding (wings folded): gravity and drag. */
    glideGravity: 140,
    glideDrag: 0.6,
    /** Stamina for boosting. */
    staminaMax: 100,
    staminaDrain: 38,
    staminaRegen: 16,
    staminaRegenPerched: 40,
    /** Max distance (cm) from the mosquito to a surface it can land on. */
    landRange: 22,
    /** Body height above the surface when perched (cm). */
    perchHeight: 0.22,
    /** Walking speed on surfaces (cm/s). */
    walkSpeed: 1.6,
    /** Mouse look sensitivity (radians per pixel). */
    lookSensitivity: 0.0021,
  },
  camera: {
    fov: 68,
    near: 0.04,
    far: 4000,
    /** Chase distance behind the mosquito (cm) while flying / perched. */
    distance: 2.9,
    perchDistance: 2.4,
    height: 0.75,
    /** Position smoothing (1/s). */
    follow: 14,
  },
} as const;
