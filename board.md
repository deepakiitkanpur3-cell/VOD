Organization Registration API
Fields:
1. Organization name Required
2. Email Required Unique
3. Username Required
4. Phone number Required
5. Logo Optional
6. Password Required

Acceptance Criteria
1. Email must be unique across the entire platform — not just within one organization. Two different organizations cannot share the same email address.
2. Organization name and email are locked permanently after registration. No API endpoint exposes an update route for these two fields
3. Phone number should follow Indian number system
4. Organization name should be min 2 chars, max 100 chars. Alphanumeric and spaces allowed. Cannot be changed after registration.
5. Logo should not exceed 2 mb size.
6. Password should be min 10 chars. Must contain at least 2 uppercase letter, 2 number, and 1 special character.
7. Passwords must be hashed using bcrypt (min cost factor 8), Plain-text passwords must never be stored or logged

---

Auth Login API
Fields:
1. Email Required
2. Password Required
3. Captcha-Token Required

Acceptance criteria
1. Login error message is always generic it should never reveals whether the email is registered or which field is wrong.
2. Account is locked after 5 consecutive failed credential attempts regardless of CAPTCHA status for 1 hour.
3. On successful verification of login credentials, it should call trigger the OTP functionality

---

AUTH-get Captcha

Description
Implement a CAPTCHA generation endpoint to protect authentication routes (login, register, password reset) from automated abuse and brute-force attacks.

Endpoint:
GET /api/v1/auth/captcha

Behavior
1. Server generates a unique CAPTCHA challenge (alphanumeric or math-based)
2. Stores the answer server-side, keyed by a captchaToken (UUID), in Redis with a TTL
3. Returns the token + visual challenge to the client
4. Client solves and submits captchaToken + captchaAnswer alongside login/register payload
5. Server verifies and deletes the key (single-use)

Acceptance Criteria
- GET /api/v1/auth/captcha returns 200 with captchaToken + base64 image
- Answer stored in Redis with 120s TTL
- Token is UUID v4, not guessable
- CAPTCHA image is unreadable by simple OCR (noise/distortion applied)
- Rate limit: max 10 requests / IP / minute
- Token is single-use — deleted after first verification attempt (pass or fail)
- No answer is ever sent in the response body

---

AUTH-verify-captcha

Overview
Implement a CAPTCHA verification endpoint that validates a user's answer against the stored challenge. This is an internal-use endpoint — called server-side during auth flows (login, register, password reset) before proceeding, not directly by the frontend as a standalone call.

Behavior
1. Receive captchaToken + captchaAnswer from client
2. Look up captcha:{captchaToken} in Redis
3. If not found → expired or already used → reject
4. Compare answer using constant-time string comparison (no timing attack)
5. Delete the Redis key immediately regardless of pass or fail (single-use)
6. Return success or failure

Acceptance Criteria
- Returns 410 if token is expired or already used
- Redis key is always deleted after first verify attempt
- Answer comparison is case-insensitive
- Answer comparison uses constant-time method (e.g. Node's crypto.timingSafeEqual)
- Returns 200 { success: false } for wrong answers — not 401
- Rate limit: max 5 verify attempts / IP / minute
- Request body validated with Zod/Typebox before any Redis call
- No internal error details leaked in response body

---

Auth Verify OTP API

---

Auth Resend OTP API

---

Auth refresh token

---

Auth Logout

---

Video Management: get all videos

---

Video Management: get a specific video based on id

---

Video Management: patch a video details

---

Video Management: Publish a particular video based on id

---

Video Management: unpublish a particular video based on id

---

Video Management: delete a particular video based on id

---

Video Management: upload a particular video

---

Dashboard Management: Search functionality based on video title

---

Settings Management: user onboarding

---

Settings Management: organizational details update

---

Analytics Section: get the watch time of the all videos for an org for a week on day basis

---

Analytics Section: get a watch time of a week on daily basis for a particular video

---

Analytics Section: get top 5 videos based on watch for a week

---

Analytics Section: most watched video for a day
