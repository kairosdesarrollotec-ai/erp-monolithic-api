import { Injectable } from '@nestjs/common';
import { getAuth } from 'firebase-admin/auth';
import { initFirebaseAdmin } from '../../../../config/firebase-admin.config';
import { SessionRevocationPort } from '../../application/ports/session-revocation.port';

@Injectable()
export class FirebaseSessionRevocationAdapter implements SessionRevocationPort {
  async revokeSessions(firebaseUid: string): Promise<void> {
    initFirebaseAdmin();
    await getAuth().revokeRefreshTokens(firebaseUid);
  }

  async clearMfaFactors(firebaseUid: string): Promise<void> {
    initFirebaseAdmin();
    await getAuth().updateUser(firebaseUid, {
      multiFactor: { enrolledFactors: null },
    });
  }
}
