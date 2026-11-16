import { SetMetadata } from '@nestjs/common';

export const ALLOW_FIRST_FACTOR_ONLY_KEY = 'allowFirstFactorOnly';

/**
 * H-SEC-01: Marca un endpoint como accesible con un ID token de primer factor
 * (sin el claim `firebase.sign_in_second_factor`). Se aplica exclusivamente a
 * los endpoints del flujo de activación de cuenta (TR-02:
 * GET /users/me/activation-status y POST /users/me/complete-activation).
 */
export const AllowFirstFactorOnly = () =>
  SetMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, true);
