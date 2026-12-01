# Staff accounts and security

Who can do what, and how sign-in is protected.

- Super admins create state admins and officers; state admins create officers (one LGA each) (`/api/v1/users`, Users page). A **temporary password is
  shown once** at creation or reset, never stored readably, and must be replaced at first sign-in (nothing else works until it is).
- Password rule: 10+ characters with letters and numbers, no common passwords. Five failed sign-ins lock the account for 15 minutes.
- Role, state and active status are read from the database on **every request**, not from the token, so deactivating a user or changing a role takes
  effect immediately. Changing or resetting a password signs out all of that user's other sessions.
- Logins, failures, lockouts, user changes, password resets, payment-setting changes and title edits are written to the audit log.
- The demo seed password (`ChangeMe123!`) is deliberately rejected as a *new* password.
