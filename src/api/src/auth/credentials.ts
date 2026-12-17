export function schoolEmail(value: unknown) {
  if (typeof value !== 'string') return;
  const email = value.trim().toLowerCase();
  if (
    /^[a-z0-9_+'%-]+(?:\.[a-z0-9_+'%-]+)*@(?:student\.)?hcmus\.edu\.vn$/.test(
      email,
    ) &&
    email.indexOf('@') <= 64
  )
    return email;
}
