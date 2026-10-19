import {randomInt} from 'node:crypto';
import {transaction} from './database.js';
import {digest, fail, text, token} from './security.js';

export async function sendVerificationEmail(email, code) {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    fail(
      503,
      'Email verification is not configured. Contact the administrator.',
    );
  }
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [email],
        subject: 'Your Commonroom verification code',
        text: `Your Commonroom verification code is ${code}. It expires in 10 minutes. If you did not request this code, ignore this email.`,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    fail(503, 'Could not send the verification email. Please try again later.');
  }
  if (!response.ok) {
    fail(
      503,
      'Could not send the verification email. Check the sending domain configuration.',
    );
  }
}

export function emailAddress(value) {
  const email = text(value, 254, true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail(400, 'Enter a valid email address.');
  }
  return email;
}

export function createVerification(
  database,
  sendEmail = sendVerificationEmail,
) {
  async function start(value) {
    const email = emailAddress(value);
    const now = Date.now();
    // Shared email quotas also apply when requests come from different IPs.
    await transaction(database, async client => {
      for (const [period, limit] of [
        [60000, 1],
        [3600000, 5],
      ]) {
        const key = digest(`signup:${period}:${email}`);
        const result = await client.query(
          'INSERT INTO auth_attempts(key,count,until_at) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN auth_attempts.until_at <= $3 THEN 1 ELSE auth_attempts.count+1 END, until_at=CASE WHEN auth_attempts.until_at <= $3 THEN $2 ELSE auth_attempts.until_at END RETURNING count',
          [key, now + period, now],
        );
        if (result.rows[0].count > limit) {
          fail(
            429,
            'Please wait before requesting another code. Limit: five emails per hour.',
          );
        }
      }
    });
    const challenge = token();
    const code = String(randomInt(1000000)).padStart(6, '0');
    await database.query('DELETE FROM signup_codes WHERE expires_at<$1', [now]);
    await database.query(
      'INSERT INTO signup_codes(email,challenge,code_hash,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO UPDATE SET challenge=$2,code_hash=$3,expires_at=$4,attempts=0,ticket_hash=NULL,verified=false',
      [email, challenge, digest(`${challenge}:${code}`), now + 600000],
    );
    try {
      await sendEmail(email, code);
    } catch (error) {
      await database.query('DELETE FROM signup_codes WHERE challenge=$1', [
        challenge,
      ]);
      throw error;
    }
    return {challenge, message: 'Check your email for a six-digit code.'};
  }

  async function verify(challengeValue, codeValue) {
    const challenge = text(challengeValue, 100, true);
    const code = text(codeValue, 6, true);
    const result = await transaction(database, async client => {
      const found = await client.query(
        'SELECT * FROM signup_codes WHERE challenge=$1 FOR UPDATE',
        [challenge],
      );
      const row = found.rows[0];
      if (
        !row ||
        row.verified ||
        row.expires_at <= Date.now() ||
        row.attempts >= 5
      ) {
        return null;
      }
      await client.query(
        'UPDATE signup_codes SET attempts=attempts+1 WHERE challenge=$1',
        [challenge],
      );
      if (row.code_hash !== digest(`${challenge}:${code}`)) {
        return null;
      }
      const ticket = token();
      await client.query(
        'UPDATE signup_codes SET verified=true,ticket_hash=$2 WHERE challenge=$1',
        [challenge, digest(ticket)],
      );
      return {ticket, email: row.email};
    });
    if (!result) {
      fail(
        403,
        'Code is incorrect, expired, or already used. Request a new code after five attempts.',
      );
    }
    return result;
  }

  return {start, verify};
}
