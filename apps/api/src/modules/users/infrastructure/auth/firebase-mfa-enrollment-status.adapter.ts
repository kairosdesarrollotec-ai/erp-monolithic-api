import { Injectable } from '@nestjs/common';
import { getAuth } from 'firebase-admin/auth';
import { initFirebaseAdmin } from '../../../../config/firebase-admin.config';
import { MfaEnrollmentStatusPort } from '../../application/ports/mfa-enrollment-status.port';

@Injectable()
export class FirebaseMfaEnrollmentStatusAdapter extends MfaEnrollmentStatusPort {
  async hasTotpFactor(firebaseUid: string): Promise<boolean> {
    initFirebaseAdmin();
    const userRecord = await getAuth().getUser(firebaseUid);
    const enrolled = userRecord.multiFactor?.enrolledFactors ?? [];
    return enrolled.some((factor) => factor.factorId === 'totp');
  }
}
